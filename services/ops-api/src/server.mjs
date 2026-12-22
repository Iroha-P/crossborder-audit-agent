import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { openOpsDb, REPO_ROOT, withTransaction, nowIso, safeJsonParse, logOpsEvent } from "./db.mjs";
import { importInitialData } from "./importer.mjs";
import { evaluateO2UnitLive, SUPPORTED_O2_RULES } from "./o2Evaluator.mjs";
import { getLlmConfig, runTicketTriageSkill, runWeeklyReportSkill } from "./skills.mjs";
import { buildAnalyticsBundle } from "./reports.mjs";
import { buildOpsExcelWorkbook } from "./excel.mjs";

const ALLOWED_STATUSES = new Set([
  "new",
  "triaged",
  "awaiting_supplement",
  "pending_review",
  "replied",
  "closed",
]);

const ALLOWED_VERDICTS = new Set(["pass", "reject", "ambiguous", "PASS", "REJECT", "UNCERTAIN"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    ...corsHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readJson(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Request body too large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON payload");
  }
}

function extractEventKey(req, body) {
  const raw =
    (typeof body?.event_key === "string" && body.event_key.trim()) ||
    (typeof req.headers["idempotency-key"] === "string" && req.headers["idempotency-key"].trim()) ||
    "";
  return raw || null;
}

/**
 * Transaction-level idempotency wrapper.
 * Checks `idempotency_keys` INSIDE `BEGIN IMMEDIATE` BEFORE executing any business mutation.
 * If the same `event_key` is replayed for the same endpoint, returns cached response without mutating DB.
 * If `txFn` throws (e.g. validation rejection), the transaction rolls back and nothing is stored.
 */
function runIdempotentTx(db, { eventKey, endpoint, txFn }) {
  return withTransaction(db, () => {
    if (eventKey) {
      const cached = db
        .prepare("SELECT endpoint, response_status, response_json FROM idempotency_keys WHERE event_key = ?")
        .get(eventKey);
      if (cached) {
        if (cached.endpoint !== endpoint) {
          throw new HttpError(409, `event_key (${eventKey}) 已被其他接口 ${cached.endpoint} 使用，禁止跨接口复用`);
        }
        const parsed = safeJsonParse(cached.response_json, {});
        return {
          status: cached.response_status,
          payload:
            parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? { ...parsed, idempotent_replay: true }
              : parsed,
        };
      }
      const existingEvent = db.prepare("SELECT event_id FROM ops_events WHERE event_key = ?").get(eventKey);
      if (existingEvent) {
        throw new HttpError(409, `event_key (${eventKey}) 已存在历史事件记录，拒绝重复写入`);
      }
    }

    const result = txFn();
    const status = result.status ?? 200;
    const payload = result.payload;

    if (eventKey) {
      db.prepare(`
        INSERT INTO idempotency_keys (event_key, endpoint, response_status, response_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(eventKey, endpoint, status, JSON.stringify(payload), nowIso());
    }
    return { status, payload };
  });
}

function desensitizeText(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(/\b1[3-9]\d{9}\b/g, "[REDACTED_PHONE]")
    .replace(/\/Users\/[^\s"'`]+/g, "[REDACTED_LOCAL_PATH]")
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, "[REDACTED_KEY]");
}

function sha256Short(str) {
  return createHash("sha256").update(String(str || "")).digest("hex").slice(0, 16);
}

function isReadableEvidenceItem(ev) {
  if (!ev) return false;
  if (ev.evidence_origin === "manual_scenario_drill") return false;
  if (ev.binding !== "MATCHED") return false;
  if (ev.is_legible !== 1) return false;
  if (typeof ev.confidence !== "number" || ev.confidence < 0.65) return false;
  if (typeof ev.clarity_score !== "number" || ev.clarity_score < 0.65) return false;
  const quote = (ev.quote || "").trim();
  if (!quote) return false;
  // For O2 key:value format lines (e.g. "主型号：" or "批次号："), empty value after colon is unreadable
  if (/^(主型号|兼容型号|批次号|标称重量|签发日|有效起始日|有效截止日)\s*[：:]\s*$/.test(quote)) {
    return false;
  }
  return true;
}

/**
 * Strict override validation bound exclusively to `ticket.run_id` and `ticket.case_key`.
 * Rejects nonexistent or cross-case evidence_ids, blocks decisive PASS on unclear/missing/ambiguous evidence,
 * and throws HttpError BEFORE any DB write.
 */
function validateOverrideInput(db, ticket, body) {
  if (!ALLOWED_VERDICTS.has(body.new_verdict) || typeof body.reason !== "string" || !body.reason.trim()) {
    throw new HttpError(400, "人工改判必须提供合法的 new_verdict 与非空改判理由 reason");
  }
  if (body.evidence_ids !== undefined && !Array.isArray(body.evidence_ids)) {
    throw new HttpError(400, "evidence_ids 必须为字符串数组");
  }

  const boundRun = db.prepare("SELECT * FROM audit_runs WHERE run_id = ? AND case_key = ?").get(
    ticket.run_id,
    ticket.case_key,
  );
  if (!boundRun) {
    throw new HttpError(400, `工单绑定运行 ${ticket.run_id} 不存在或与案件不匹配，拒绝改判`);
  }

  const boundEvidence = db
    .prepare("SELECT * FROM evidence_items WHERE run_id = ? AND case_key = ? ORDER BY evidence_id")
    .all(ticket.run_id, ticket.case_key);
  const boundMap = new Map(boundEvidence.map((e) => [e.evidence_id, e]));

  const citedIds = Array.isArray(body.evidence_ids)
    ? [...new Set(body.evidence_ids.map((x) => (typeof x === "string" ? x.trim() : "")))]
    : [];

  for (const id of citedIds) {
    if (!id) {
      throw new HttpError(400, "evidence_ids 包含空字符串，拒绝写入");
    }
    const ev = boundMap.get(id);
    if (!ev) {
      const other = db.prepare("SELECT case_key, run_id FROM evidence_items WHERE evidence_id = ?").get(id);
      if (other) {
        throw new HttpError(
          400,
          `跨案/跨运行引文拦截：证据 ${id} 属于案件 ${other.case_key}（run ${other.run_id}），不属于当前工单绑定运行 ${ticket.run_id}，拒绝写入`,
        );
      }
      throw new HttpError(
        400,
        `无效引文拦截：证据 ${id} 在当前工单绑定运行 ${ticket.run_id} 中不存在，拒绝写入`,
      );
    }
    if (ev.binding === "CONFLICT") {
      throw new HttpError(400, `证据 ${id} 存在跨款归属冲突（CONFLICT），禁止用于人工改判`);
    }
    if (ev.evidence_origin === "manual_scenario_drill") {
      throw new HttpError(400, `证据 ${id} 为手填情景演练值（非原图 OCR），禁止作为原件证据用于人工改判`);
    }
  }

  const lower = body.new_verdict.toLowerCase();
  const isPass = lower === "pass";
  const isReject = lower === "reject";
  const isDecisive = isPass || isReject;

  if (isDecisive) {
    if (boundRun.is_scenario_drill === 1 || boundRun.execution_mode === "scenario_drill_sim") {
      throw new HttpError(
        400,
        `当前工单绑定运行 ${ticket.run_id} 为手填情景演练（非原图 OCR），禁止作为正式放行或定案依据`,
      );
    }
    if (boundRun.execution_status !== "ok") {
      throw new HttpError(
        400,
        `当前工单绑定运行 ${ticket.run_id} 状态为 ${boundRun.execution_status}（未支持或异常），证据不明不得改判为 ${body.new_verdict}`,
      );
    }
    if (citedIds.length === 0) {
      throw new HttpError(
        400,
        `改判为确定性结论 ${body.new_verdict} 必须显式提供当前绑定运行 ${ticket.run_id} 下的有效 evidence_ids，禁止无据放行或驳回`,
      );
    }
    for (const id of citedIds) {
      const ev = boundMap.get(id);
      if (!isReadableEvidenceItem(ev)) {
        throw new HttpError(
          400,
          `证据不明拦截：引文 ${id} 清晰度/置信度不足（${Number(ev.confidence).toFixed(2)}）、缺值或归属未确认（${ev.binding}），不得改判为 ${body.new_verdict}`,
        );
      }
    }
  }

  if (isPass) {
    const runVerdictLow = (boundRun.verdict || "").toLowerCase();
    if (!runVerdictLow || runVerdictLow === "ambiguous" || runVerdictLow === "uncertain") {
      throw new HttpError(
        400,
        `证据不明禁止放行：当前绑定运行 ${ticket.run_id} 结论为 ${boundRun.verdict ?? "空"}，存在缺失、模糊或归属未确认证据，请先完成清晰补件复审`,
      );
    }
    if (boundEvidence.length === 0 || boundEvidence.some((ev) => !isReadableEvidenceItem(ev))) {
      throw new HttpError(
        400,
        `证据不明禁止放行：当前绑定运行 ${ticket.run_id} 包含低清晰度/缺值/归属未确认证据，拒绝改判为 ${body.new_verdict}`,
      );
    }
  }

  return { boundRun, citedIds };
}

function getTicketDetail(db, ticketId) {
  const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
  if (!ticket) return null;
  const auditCase = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(ticket.case_key);
  const rule = db
    .prepare("SELECT * FROM rules_catalog WHERE rule_namespace = ? AND rule_id = ? AND rule_version = ?")
    .get(auditCase.rule_namespace, auditCase.rule_id, auditCase.rule_version);

  // Strictly scope submissions & runs to THIS ticket (+ shared baseline v1 where origin_ticket_id IS NULL)
  // so multiple tickets sharing a case_key NEVER leak another ticket's latest run or supplement!
  const submissions = db
    .prepare(`
      SELECT * FROM case_submissions
      WHERE case_key = ?
        AND (
          submission_version = ?
          OR origin_ticket_id = ?
          OR (origin_ticket_id IS NULL AND submission_version = 1)
        )
      ORDER BY submission_version ASC
    `)
    .all(ticket.case_key, ticket.submission_version, ticketId)
    .map((s) => ({
      ...s,
      materials: safeJsonParse(s.materials_json, []),
      ocr: safeJsonParse(s.ocr_json, {}),
    }));

  const runs = db
    .prepare(`
      SELECT * FROM audit_runs
      WHERE case_key = ?
        AND (
          run_id = ?
          OR origin_ticket_id = ?
          OR (origin_ticket_id IS NULL AND submission_version = 1)
        )
      ORDER BY submission_version ASC, created_at ASC, rowid ASC
    `)
    .all(ticket.case_key, ticket.run_id, ticketId)
    .map((r) => ({
      ...r,
      raw_payload: safeJsonParse(r.raw_payload_json, {}),
      evidence_items: db
        .prepare("SELECT * FROM evidence_items WHERE run_id = ? AND case_key = ? ORDER BY evidence_id")
        .all(r.run_id, ticket.case_key)
        .map((e) => ({ ...e, bbox: safeJsonParse(e.bbox_json, [0, 0, 1, 1]) })),
    }));

  const boundRun = runs.find((r) => r.run_id === ticket.run_id) || null;

  const overrides = db
    .prepare("SELECT * FROM ticket_overrides WHERE ticket_id = ? ORDER BY created_at DESC")
    .all(ticketId)
    .map((o) => ({ ...o, evidence_ids: safeJsonParse(o.evidence_ids_json, []) }));
  const supplements = db
    .prepare("SELECT * FROM supplement_requests WHERE ticket_id = ? ORDER BY created_at DESC")
    .all(ticketId)
    .map((s) => ({ ...s, requested_items: safeJsonParse(s.requested_items_json, []) }));
  const skillRuns = db
    .prepare("SELECT * FROM skill_runs WHERE ticket_id = ? ORDER BY created_at DESC")
    .all(ticketId)
    .map((s) => ({
      ...s,
      input_summary: safeJsonParse(s.input_summary_json, {}),
      output: safeJsonParse(s.output_json, {}),
    }));
  const linkedRequirements = db
    .prepare(`
      SELECT r.*
      FROM requirements r
      INNER JOIN requirement_tickets rt ON rt.req_id = r.req_id
      WHERE rt.ticket_id = ?
      ORDER BY r.priority, r.req_id
    `)
    .all(ticketId)
    .map((r) => ({ ...r, experiment_design: safeJsonParse(r.experiment_design_json, {}) }));
  const relatedFaqs = db
    .prepare(`
      SELECT * FROM faqs
      WHERE rule_namespace = ? AND rule_id = ? AND status = 'approved'
      ORDER BY version DESC
    `)
    .all(auditCase.rule_namespace, auditCase.rule_id);
  const events = db
    .prepare("SELECT * FROM ops_events WHERE ticket_id = ? ORDER BY created_at DESC LIMIT 40")
    .all(ticketId)
    .map((e) => ({ ...e, payload: safeJsonParse(e.payload_json, {}) }));

  return {
    ticket,
    bound_run: boundRun,
    audit_case: {
      ...auditCase,
      declaration: safeJsonParse(auditCase.declaration_json, {}),
    },
    rule,
    submissions,
    runs,
    overrides,
    supplements,
    skill_runs: skillRuns,
    linked_requirements: linkedRequirements,
    related_faqs: relatedFaqs,
    events,
  };
}

function isSyntheticHarnessCase(rawCaseId, auditRequest = null) {
  if (typeof rawCaseId === "string" && /^CASE-\d+$/i.test(rawCaseId.trim())) {
    return true;
  }
  const mats = Array.isArray(auditRequest?.materials) ? auditRequest.materials : [];
  if (
    mats.some((m) => {
      const u = String(m?.file_url || m?.relative_path || "");
      return u.startsWith("/samples/") || u.includes("synthetic_v1");
    })
  ) {
    return true;
  }
  return false;
}

function persistHarnessRunAndCreateTicket(
  db,
  { auditRequest, auditResponse, merchantQuestion, actor = "ops_demo", isSimulated = undefined },
) {
  const createdAt = nowIso();
  const rawCaseId = auditResponse.case_id || auditRequest.case_id;
  const runId = auditResponse.audit_run_id;
  if (!rawCaseId || !runId) {
    throw new HttpError(400, "Missing case_id or audit_run_id from harness response");
  }
  const caseKey = `harness:${rawCaseId}`;
  const decl = auditRequest?.declaration || {};
  const ruleResults = Array.isArray(auditResponse.rule_results) ? auditResponse.rule_results : [];
  const primaryRule = ruleResults[0] || { rule_id: "B001", rule_version: auditResponse.rule_version || "v2.0" };
  const ticketId = `TKT-KERN-${rawCaseId}-${runId.slice(-6).toUpperCase()}`;
  const isSyntheticCase = isSyntheticHarnessCase(rawCaseId, auditRequest);
  // Real kernel execution mode (pi_harness_live) is ALWAYS preserved in audit_runs,
  // while synthetic cases (e.g. CASE-001..016) & drill-linked tickets MUST have tickets.is_simulated = 1
  // so they are NEVER counted into "仅看真实非模拟数据 (is_simulated = 0)"!
  const ticketIsSimulated = isSyntheticCase ? 1 : isSimulated === false ? 0 : 1;

  return withTransaction(db, () => {
    const existingCase = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(caseKey);
    const subVersion = 1;

    if (!existingCase) {
      db.prepare(`
        INSERT INTO audit_cases (
          case_key, source, group_id, raw_case_id, sample_id, sku_id,
          rule_namespace, rule_id, rule_version, title, category, market,
          review_date, declaration_json, is_supported, latest_submission_version,
          created_at, updated_at
        ) VALUES (?, 'harness_live_kernel', ?, ?, ?, ?, 'harness', ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
      `).run(
        caseKey,
        `harness-group:${rawCaseId}:${primaryRule.rule_id}`,
        rawCaseId,
        rawCaseId,
        decl.sku_id || rawCaseId,
        primaryRule.rule_id,
        auditResponse.rule_version || "v2.0",
        decl.title || `${rawCaseId} (${primaryRule.rule_id})`,
        decl.category || "APPAREL",
        decl.target_market || "US",
        createdAt.slice(0, 10),
        JSON.stringify(decl),
        createdAt,
        createdAt,
      );

      db.prepare(`
        INSERT INTO case_submissions (
          submission_id, case_key, submission_version, submission_type, is_scenario_drill,
          origin_ticket_id, note, materials_json, ocr_json, created_by, created_at
        ) VALUES (?, ?, 1, 'initial', 0, NULL, ?, ?, '{}', ?, ?)
      `).run(
        `sub_${rawCaseId}_v1`,
        caseKey,
        isSyntheticCase
          ? "来自 pi-audit-harness 真实内核执行的合成样本材料（非真实线上商家原件）"
          : "来自 pi-audit-harness 真实内核执行的原始案件材料",
        JSON.stringify(auditRequest?.materials || []),
        actor,
        createdAt,
      );
    } else {
      db.prepare(`
        UPDATE audit_cases
        SET rule_id = ?, rule_version = ?, updated_at = ?
        WHERE case_key = ?
      `).run(primaryRule.rule_id, auditResponse.rule_version || existingCase.rule_version, createdAt, caseKey);
    }

    const existingRun = db.prepare("SELECT run_id FROM audit_runs WHERE run_id = ?").get(runId);
    if (!existingRun) {
      db.prepare(`
        INSERT INTO audit_runs (
          run_id, has_original_run_id, case_key, submission_version, origin_ticket_id, source, raw_case_id,
          rule_namespace, rule_id, rule_version, execution_mode, execution_status,
          verdict, summary, ocr_cache_scope, model_name, latency_ms,
          prompt_tokens, completion_tokens, raw_payload_json, created_at
        ) VALUES (?, 1, ?, ?, ?, 'harness_live_kernel', ?, 'harness', ?, ?, 'pi_harness_live', 'ok', ?, ?, 'harness_live_pipeline', NULL, ?, NULL, NULL, ?, ?)
      `).run(
        runId,
        caseKey,
        subVersion,
        ticketId,
        rawCaseId,
        primaryRule.rule_id,
        auditResponse.rule_version || "v2.0",
        auditResponse.overall_verdict,
        auditResponse.summary || "",
        typeof auditResponse.total_latency_ms === "number" ? Math.round(auditResponse.total_latency_ms) : null,
        JSON.stringify({
          ...auditResponse,
          material_nature: isSyntheticCase ? "synthetic_case_material" : "external_material",
          ticket_is_simulated: Boolean(ticketIsSimulated),
        }),
        createdAt,
      );

      const matMap = new Map((auditRequest?.materials || []).map((m) => [m.file_id, m]));
      const insertEv = db.prepare(`
        INSERT OR IGNORE INTO evidence_items (
          evidence_id, run_id, case_key, submission_version, material_id, relative_path,
          page_index, role, face, sku_id, binding, bbox_json, quote, confidence, clarity_score, is_legible, evidence_origin
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'MATCHED', ?, ?, ?, ?, 1, 'harness_live_anchor')
      `);

      let evSeq = 0;
      for (const rr of ruleResults) {
        for (const anchor of rr.evidence_anchors || []) {
          evSeq++;
          const mat = matMap.get(anchor.file_id);
          const relPath = mat?.file_url || `/samples/${rawCaseId.toLowerCase().replace(/-/g, "_")}/${anchor.file_id}`;
          insertEv.run(
            `ev_${runId.slice(-8)}_${evSeq}`,
            runId,
            caseKey,
            subVersion,
            anchor.file_id,
            relPath,
            anchor.page ?? 1,
            anchor.material_type || "CERTIFICATE",
            decl.sku_id || rawCaseId,
            JSON.stringify(anchor.bbox || [0, 0, 1, 1]),
            anchor.quote || "",
            Number(anchor.confidence ?? 1),
            Number(anchor.confidence ?? 1),
          );
        }
      }
    }

    const existingTicket = db.prepare("SELECT ticket_id FROM tickets WHERE ticket_id = ?").get(ticketId);
    if (!existingTicket) {
      db.prepare(`
        INSERT INTO tickets (
          ticket_id, case_key, run_id, submission_version, source, group_id,
          merchant_alias, is_simulated, ticket_type, scenario_tag, priority, priority_reason,
          status, reopen_count, merchant_question, issue_category, root_cause_hypothesis,
          current_verdict, draft_reply, draft_source, draft_edited, draft_adopted,
          final_reply, assigned_to, expected_action, first_response_ms,
          created_at, updated_at, resolved_at
        ) VALUES (?, ?, ?, ?, 'harness_live_kernel', ?, ?, ?, 'kernel_escalation', ?, ?, ?, 'new', 0, ?, ?, ?, ?, '', NULL, 0, 0, '', '运营值班', 'human_verify_and_trace', NULL, ?, ?, NULL)
      `).run(
        ticketId,
        caseKey,
        runId,
        subVersion,
        `harness-group:${rawCaseId}:${primaryRule.rule_id}`,
        isSyntheticCase ? `SIM-KERN-${rawCaseId}` : `KERN-${rawCaseId}`,
        ticketIsSimulated,
        isSyntheticCase ? "live_harness_synthetic_drill" : "live_harness_linked",
        auditResponse.overall_verdict === "REJECT" ? "P1_HIGH" : "P2_MEDIUM",
        isSyntheticCase
          ? `来自真实 pi-audit-harness 运行（run_id: ${runId}，版本 ${auditResponse.rule_version}；合成材料演练工单，不计入真实线上业务统计）`
          : `来自真实 pi-audit-harness 运行（run_id: ${runId}，版本 ${auditResponse.rule_version}）`,
        merchantQuestion ||
          `【内核演练关联工单】合成样本 ${rawCaseId} 在真实内核版本 ${auditResponse.rule_version} 下结论为 ${auditResponse.overall_verdict}，请核对证据锚点并演练复核闭环。`,
        auditResponse.overall_verdict === "REJECT" ? "服装/跨境规则核验驳回" : "内核运行复核",
        auditResponse.summary || "",
        auditResponse.overall_verdict,
        createdAt,
        createdAt,
      );
    }

    logOpsEvent(db, {
      event_key: `kernel_link:${runId}`,
      event_type: "kernel_run_linked",
      actor,
      is_demo_account: ticketIsSimulated,
      ticket_id: ticketId,
      case_key: caseKey,
      run_id: runId,
      duration_ms: auditResponse.total_latency_ms ?? null,
      payload: {
        raw_case_id: rawCaseId,
        rule_version: auditResponse.rule_version,
        overall_verdict: auditResponse.overall_verdict,
        execution_mode: "pi_harness_live",
        material_nature: isSyntheticCase ? "synthetic_case_material" : "external_material",
        ticket_is_simulated: Boolean(ticketIsSimulated),
      },
      created_at: createdAt,
    });

    return {
      ticket_id: ticketId,
      run_id: runId,
      case_key: caseKey,
      execution_mode: "pi_harness_live",
      is_simulated: Boolean(ticketIsSimulated),
      material_nature: isSyntheticCase ? "synthetic_case_material" : "external_material",
    };
  });
}

export function createOpsServer(options = {}) {
  const repoRoot = options.repoRoot || REPO_ROOT;
  const harnessApiUrl = (options.harnessApiUrl || process.env.HARNESS_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
  const o2AssetsBase = path.join(repoRoot, "benchmarks", "o2", "local", "data", "03_公开开发集", "inputs");
  const { db, dbPath } = openOpsDb(options.dbPath);

  if (options.autoInit !== false) {
    const count = db.prepare("SELECT COUNT(*) AS c FROM audit_cases").get().c;
    if (count === 0) {
      importInitialData(db, { repoRoot });
    }
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = urlObj.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    try {
      // Health
      if (req.method === "GET" && (pathname === "/health" || pathname === "/api/v1/ops/health")) {
        const llm = getLlmConfig();
        return sendJson(res, 200, {
          status: "ok",
          service: "egagent-ops-api",
          version: "0.7.1",
          db_initialized: true,
          harness_api_url: harnessApiUrl,
          llm_configured: llm.configured,
          llm_model: llm.model,
          counts: {
            cases: db.prepare("SELECT COUNT(*) AS c FROM audit_cases").get().c,
            runs: db.prepare("SELECT COUNT(*) AS c FROM audit_runs").get().c,
            tickets: db.prepare("SELECT COUNT(*) AS c FROM tickets").get().c,
            requirements: db.prepare("SELECT COUNT(*) AS c FROM requirements").get().c,
            faqs: db.prepare("SELECT COUNT(*) AS c FROM faqs").get().c,
          },
        });
      }

      // Safe read-only O2 original image asset endpoint
      if (req.method === "GET" && pathname.startsWith("/api/v1/ops/o2-assets/")) {
        const rel = decodeURIComponent(pathname.slice("/api/v1/ops/o2-assets/".length));
        if (!rel || rel.includes("..") || !rel.startsWith("assets/")) {
          throw new HttpError(400, "Invalid O2 asset path");
        }
        if (!fs.existsSync(o2AssetsBase)) throw new HttpError(404, "O2 assets directory unavailable");
        const realBase = fs.realpathSync(o2AssetsBase);
        const resolved = path.resolve(realBase, rel);
        if (!resolved.startsWith(realBase + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          throw new HttpError(404, "Asset not found");
        }
        const ext = path.extname(resolved).toLowerCase();
        const mime = ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "application/octet-stream";
        const data = fs.readFileSync(resolved);
        res.writeHead(200, {
          ...corsHeaders,
          "Content-Type": mime,
          "Content-Length": data.length,
          "Cache-Control": "private, max-age=3600",
        });
        res.end(data);
        return;
      }

      // Sources & O2 64-unit coverage table (baseline per-case run)
      if (req.method === "GET" && pathname === "/api/v1/ops/sources") {
        const sources = db.prepare("SELECT * FROM sources ORDER BY is_simulated ASC, source_id").all();
        const rules = db.prepare("SELECT * FROM rules_catalog ORDER BY rule_namespace, is_supported DESC, rule_id, rule_version").all();
        return sendJson(res, 200, { sources, rules });
      }

      if (req.method === "GET" && pathname === "/api/v1/ops/coverage") {
        const rows = db
          .prepare(`
            SELECT
              c.case_key, c.raw_case_id, c.sample_id, c.source, c.rule_namespace, c.rule_id, c.rule_version,
              c.title, c.category, c.is_supported, c.latest_submission_version,
              COALESCE(rc.title, c.rule_id) AS rule_title,
              r.run_id, r.execution_mode, r.execution_status, r.verdict, r.summary,
              (SELECT COUNT(*) FROM evidence_items e WHERE e.run_id = r.run_id) AS evidence_count,
              (SELECT ticket_id FROM tickets t WHERE t.case_key = c.case_key ORDER BY t.created_at ASC LIMIT 1) AS primary_ticket_id
            FROM audit_cases c
            INNER JOIN (
              SELECT case_key,
                     COALESCE(
                       MIN(CASE WHEN is_scenario_drill = 0 AND origin_ticket_id IS NULL THEN rowid END),
                       MAX(CASE WHEN is_scenario_drill = 0 THEN rowid END)
                     ) AS target_rowid
              FROM audit_runs
              GROUP BY case_key
            ) lr ON lr.case_key = c.case_key AND lr.target_rowid IS NOT NULL
            INNER JOIN audit_runs r ON r.rowid = lr.target_rowid
            LEFT JOIN rules_catalog rc
              ON rc.rule_namespace = c.rule_namespace AND rc.rule_id = c.rule_id AND rc.rule_version = c.rule_version
            ORDER BY c.source, c.is_supported DESC, c.rule_id, c.rule_version, c.raw_case_id
          `)
          .all();
        return sendJson(res, 200, { total: rows.length, rows });
      }

      // Tickets list
      if (req.method === "GET" && pathname === "/api/v1/ops/tickets") {
        const source = urlObj.searchParams.get("source") || "all";
        const ruleId = urlObj.searchParams.get("rule_id") || "all";
        const status = urlObj.searchParams.get("status") || "all";
        const sim = urlObj.searchParams.get("is_simulated") || "all";
        const search = (urlObj.searchParams.get("q") || "").trim().toLowerCase();

        const where = [];
        const params = [];
        if (source !== "all") { where.push("t.source = ?"); params.push(source); }
        if (ruleId !== "all") { where.push("c.rule_id = ?"); params.push(ruleId); }
        if (status !== "all") { where.push("t.status = ?"); params.push(status); }
        if (sim === "0" || sim === "1") { where.push("t.is_simulated = ?"); params.push(Number(sim)); }
        const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

        let rows = db
          .prepare(`
            SELECT
              t.*,
              c.raw_case_id, c.sample_id, c.sku_id, c.rule_namespace, c.rule_id, c.rule_version,
              c.title AS case_title, c.category, c.is_supported, c.latest_submission_version,
              r.execution_mode, r.is_scenario_drill, r.execution_status, r.verdict AS run_verdict, r.has_original_run_id,
              (SELECT COUNT(*) FROM evidence_items e WHERE e.run_id = t.run_id) AS evidence_count,
              (SELECT COUNT(*) FROM ticket_overrides o WHERE o.ticket_id = t.ticket_id) AS override_count,
              (SELECT COUNT(*) FROM supplement_requests s WHERE s.ticket_id = t.ticket_id) AS supplement_count
            FROM tickets t
            INNER JOIN audit_cases c ON c.case_key = t.case_key
            INNER JOIN audit_runs r ON r.run_id = t.run_id
            ${whereSql}
            ORDER BY
              CASE t.source WHEN 'harness_live_kernel' THEN 0 ELSE 1 END,
              CASE t.priority WHEN 'P0_URGENT' THEN 0 WHEN 'P1_HIGH' THEN 1 WHEN 'P2_MEDIUM' THEN 2 ELSE 3 END,
              t.created_at ASC
          `)
          .all(...params);

        if (search) {
          rows = rows.filter((r) =>
            [r.ticket_id, r.raw_case_id, r.sku_id, r.rule_id, r.issue_category, r.merchant_question, r.run_id]
              .join(" ")
              .toLowerCase()
              .includes(search),
          );
        }
        return sendJson(res, 200, { total: rows.length, tickets: rows });
      }

      // Create ticket on an existing case (binds strictly to baseline run or explicitly specified run_id, never another ticket's private run!)
      if (req.method === "POST" && pathname === "/api/v1/ops/tickets") {
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: "POST /api/v1/ops/tickets",
          txFn: () => {
            const caseKey = body.case_key;
            if (!caseKey || typeof body.merchant_question !== "string" || !body.merchant_question.trim()) {
              throw new HttpError(400, "Expected case_key and non-empty merchant_question");
            }
            const auditCase = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(caseKey);
            if (!auditCase) throw new HttpError(404, `Case not found: ${caseKey}`);

            let boundRun;
            if (body.run_id) {
              boundRun = db.prepare("SELECT * FROM audit_runs WHERE run_id = ? AND case_key = ?").get(body.run_id, caseKey);
              if (!boundRun) throw new HttpError(400, `Specified run_id ${body.run_id} does not belong to case ${caseKey}`);
            } else {
              boundRun =
                db
                  .prepare("SELECT * FROM audit_runs WHERE case_key = ? AND origin_ticket_id IS NULL ORDER BY submission_version ASC, rowid ASC LIMIT 1")
                  .get(caseKey) ||
                db.prepare("SELECT * FROM audit_runs WHERE case_key = ? ORDER BY submission_version ASC, rowid ASC LIMIT 1").get(caseKey);
            }
            if (!boundRun) throw new HttpError(400, `No baseline run found for case ${caseKey}`);

            const ticketId = `TKT-NEW-${randomUUID().slice(0, 8).toUpperCase()}`;
            const createdAt = nowIso();

            db.prepare(`
              INSERT INTO tickets (
                ticket_id, case_key, run_id, submission_version, source, group_id,
                merchant_alias, is_simulated, ticket_type, scenario_tag, priority, priority_reason,
                status, reopen_count, merchant_question, issue_category, root_cause_hypothesis,
                current_verdict, draft_reply, draft_source, draft_edited, draft_adopted,
                final_reply, assigned_to, expected_action, first_response_ms,
                created_at, updated_at, resolved_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_created', ?, ?, 'new', 0, ?, '待分诊', '', ?, '', NULL, 0, 0, '', ?, '', NULL, ?, ?, NULL)
            `).run(
              ticketId,
              caseKey,
              boundRun.run_id,
              boundRun.submission_version,
              auditCase.source === "harness_live_kernel" ? "harness_live_kernel" : "ops_controlled_sim",
              body.group_id || auditCase.group_id,
              body.merchant_alias || "SIM-CUSTOM",
              body.is_simulated === false &&
              auditCase.source === "harness_live_kernel" &&
              !isSyntheticHarnessCase(auditCase.raw_case_id)
                ? 0
                : 1,
              body.ticket_type || "consultation",
              body.priority || "P2_MEDIUM",
              body.priority_reason || "运营手动建单",
              body.merchant_question.trim(),
              boundRun.verdict,
              body.assigned_to || "运营值班",
              createdAt,
              createdAt,
            );

            logOpsEvent(db, {
              event_key: eventKey || `ticket_create:${ticketId}`,
              event_type: "ticket_created",
              actor: body.actor || "ops_demo",
              ticket_id: ticketId,
              case_key: caseKey,
              run_id: boundRun.run_id,
              created_at: createdAt,
            });
            return { status: 201, payload: getTicketDetail(db, ticketId) };
          },
        });
        return sendJson(res, status, payload);
      }

      // Ticket detail
      const ticketMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)$/);
      if (ticketMatch && req.method === "GET") {
        const detail = getTicketDetail(db, decodeURIComponent(ticketMatch[1]));
        if (!detail) throw new HttpError(404, "Ticket not found");
        return sendJson(res, 200, detail);
      }

      // Ticket PATCH (transaction-level idempotent reopen, confirm_reply, edit draft, status change!)
      if (ticketMatch && req.method === "PATCH") {
        const ticketId = decodeURIComponent(ticketMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        const action = body.action || "update";

        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `PATCH /api/v1/ops/tickets/${ticketId}`,
          txFn: () => {
            const existing = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
            if (!existing) throw new HttpError(404, "Ticket not found");

            const updatedAt = nowIso();
            const actor = body.actor || "ops_demo";

            let nextStatus = existing.status;
            let reopenCount = existing.reopen_count;
            let draftReply = existing.draft_reply;
            let draftSource = existing.draft_source;
            let draftEdited = existing.draft_edited;
            let draftAdopted = existing.draft_adopted;
            let finalReply = existing.final_reply;
            let firstResponseMs = existing.first_response_ms;
            let resolvedAt = existing.resolved_at;
            let issueCategory = body.issue_category ?? existing.issue_category;
            let rootCause = body.root_cause_hypothesis ?? existing.root_cause_hypothesis;
            let priority = body.priority ?? existing.priority;

            if (action === "reopen") {
              nextStatus = "pending_review";
              reopenCount = existing.reopen_count + 1;
              resolvedAt = null;
              logOpsEvent(db, {
                event_key: eventKey || `reopen:${ticketId}:${reopenCount}:${randomUUID().slice(0, 6)}`,
                event_type: "ticket_reopened",
                actor,
                ticket_id: ticketId,
                case_key: existing.case_key,
                run_id: existing.run_id,
                payload: { reason: body.reason || "人工重开复查", reopen_count: reopenCount },
                created_at: updatedAt,
              });
            } else if (action === "confirm_reply") {
              const replyText =
                typeof body.final_reply === "string" && body.final_reply.trim()
                  ? body.final_reply.trim()
                  : draftReply.trim();
              if (!replyText) throw new HttpError(400, "请先生成或填写答复草稿后再确认");
              const edited = replyText !== existing.draft_reply;
              finalReply = replyText;
              draftReply = replyText;
              draftEdited = existing.draft_edited || (edited ? 1 : 0);
              draftAdopted = 1;
              if (!draftSource) draftSource = "human_edited";
              nextStatus = body.close_after_reply ? "closed" : "replied";
              resolvedAt = updatedAt;
              firstResponseMs =
                typeof body.duration_ms === "number" && body.duration_ms > 0
                  ? Math.round(body.duration_ms)
                  : existing.first_response_ms ?? 15000;
              logOpsEvent(db, {
                event_key: eventKey || `confirm_reply:${ticketId}:${sha256Short(replyText)}:${randomUUID().slice(0, 6)}`,
                event_type: "reply_confirmed",
                actor,
                ticket_id: ticketId,
                case_key: existing.case_key,
                run_id: existing.run_id,
                duration_ms: firstResponseMs,
                payload: { edited, external_sent: false, note: "仅内部确认存档，不外发商家消息" },
                created_at: updatedAt,
              });
            } else {
              if (typeof body.draft_reply === "string" && body.draft_reply !== existing.draft_reply) {
                draftReply = body.draft_reply;
                draftEdited = 1;
                if (!draftSource) draftSource = "human_edited";
                logOpsEvent(db, {
                  event_key: eventKey || `edit_draft:${ticketId}:${sha256Short(draftReply)}:${randomUUID().slice(0, 6)}`,
                  event_type: "draft_edited",
                  actor,
                  ticket_id: ticketId,
                  case_key: existing.case_key,
                  run_id: existing.run_id,
                  created_at: updatedAt,
                });
              }
              if (body.status) {
                if (!ALLOWED_STATUSES.has(body.status)) throw new HttpError(400, `Unsupported status: ${body.status}`);
                nextStatus = body.status;
                if (nextStatus === "closed" && !resolvedAt) resolvedAt = updatedAt;
              }
            }

            db.prepare(`
              UPDATE tickets
              SET status = ?, reopen_count = ?, draft_reply = ?, draft_source = ?,
                  draft_edited = ?, draft_adopted = ?, final_reply = ?,
                  issue_category = ?, root_cause_hypothesis = ?, priority = ?,
                  first_response_ms = ?, resolved_at = ?, updated_at = ?
              WHERE ticket_id = ?
            `).run(
              nextStatus,
              reopenCount,
              draftReply,
              draftSource,
              draftEdited,
              draftAdopted,
              finalReply,
              issueCategory,
              rootCause,
              priority,
              firstResponseMs,
              resolvedAt,
              updatedAt,
              ticketId,
            );
            return { status: 200, payload: getTicketDetail(db, ticketId) };
          },
        });
        return sendJson(res, status, payload);
      }

      // Ticket Triage Skill (supports event_key idempotency!)
      const triageMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/triage$/);
      if (triageMatch && req.method === "POST") {
        const ticketId = decodeURIComponent(triageMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        if (eventKey) {
          const cached = db
            .prepare("SELECT endpoint, response_status, response_json FROM idempotency_keys WHERE event_key = ?")
            .get(eventKey);
          if (cached) {
            if (cached.endpoint !== `POST /api/v1/ops/tickets/${ticketId}/triage`) {
              throw new HttpError(409, `event_key (${eventKey}) 已被其他接口使用`);
            }
            return sendJson(res, cached.response_status, { ...safeJsonParse(cached.response_json, {}), idempotent_replay: true });
          }
        }
        const skillResult = await runTicketTriageSkill(db, {
          ticketId,
          requestedMode: body.mode || "auto",
          actor: body.actor || "ops_demo",
        });
        const responsePayload = { skill_result: skillResult, detail: getTicketDetail(db, ticketId) };
        withTransaction(db, () => {
          logOpsEvent(db, {
            event_key: eventKey || `triage:${skillResult.skill_run_id}`,
            event_type: "triage_run",
            actor: body.actor || "ops_demo",
            ticket_id: ticketId,
            run_id: db.prepare("SELECT run_id FROM tickets WHERE ticket_id = ?").get(ticketId)?.run_id ?? null,
            duration_ms: skillResult.latency_ms,
            payload: {
              execution_mode: skillResult.execution_mode,
              status: skillResult.status,
              recommended_action: skillResult.output.recommended_action,
            },
          });
          if (eventKey) {
            db.prepare(
              "INSERT OR IGNORE INTO idempotency_keys (event_key, endpoint, response_status, response_json, created_at) VALUES (?, ?, 200, ?, ?)",
            ).run(eventKey, `POST /api/v1/ops/tickets/${ticketId}/triage`, JSON.stringify(responsePayload), nowIso());
          }
        });
        return sendJson(res, 200, responsePayload);
      }

      // Live O2 4-rule re-evaluation strictly on THIS ticket's bound submission_version (never steals another ticket's submission!)
      const rerunMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/rerun-rule$/);
      if (rerunMatch && req.method === "POST") {
        const ticketId = decodeURIComponent(rerunMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);

        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `POST /api/v1/ops/tickets/${ticketId}/rerun-rule`,
          txFn: () => {
            const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
            if (!ticket) throw new HttpError(404, "Ticket not found");
            const c = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(ticket.case_key);
            if (c.rule_namespace !== "o2") {
              throw new HttpError(400, "当前仅 O2 案件支持四规则现场重跑；服装/跨境整案请使用真实 pi-audit-harness 内核入口。");
            }
            const subRow = db
              .prepare("SELECT * FROM case_submissions WHERE case_key = ? AND submission_version = ?")
              .get(c.case_key, ticket.submission_version);
            if (!subRow) throw new HttpError(404, `Submission v${ticket.submission_version} not found for ${c.case_key}`);

            const subMaterials = safeJsonParse(subRow.materials_json, []);
            const subOcr = safeJsonParse(subRow.ocr_json, {});
            const decl = safeJsonParse(c.declaration_json, {});
            const unit = {
              audit_unit_id: c.raw_case_id,
              sample_id: c.sample_id,
              rule_id: c.rule_id,
              rule_version: c.rule_version,
              review_date: c.review_date,
              metadata: {
                ...decl,
                material_context: (() => {
                  const ctx = { ...(decl?.material_context || {}) };
                  if (c.rule_id === "R041") {
                    for (const m of subMaterials) {
                      ctx[m.material_id] = {
                        ...(ctx[m.material_id] || {}),
                        sku_id: ctx[m.material_id]?.sku_id || m.sku_id || c.sku_id,
                        binding: ctx[m.material_id]?.binding || m.binding || "MATCHED",
                      };
                    }
                  }
                  return ctx;
                })(),
              },
              materials: subMaterials,
            };

            const started = performance.now();
            const isDrillSubmission = subRow.is_scenario_drill === 1;
            const evalResult = evaluateO2UnitLive(unit, subOcr);
            const latencyMs = Math.max(1, Math.round(performance.now() - started));
            const runId = isDrillSubmission ? `o2_drill_${randomUUID().slice(0, 12)}` : `o2_live_${randomUUID().slice(0, 12)}`;
            const createdAt = nowIso();
            const ocrScope =
              subRow.submission_version === 1
                ? "benchmarks/o2/local/ocr.json (cached)"
                : `submission_v${subRow.submission_version}_supplement_ocr${isDrillSubmission ? " (手填情景演练·非原图OCR)" : ""}`;
            const formalVerdict = isDrillSubmission ? "ambiguous" : evalResult.verdict;
            const formalSummary = isDrillSubmission
              ? `【手填情景演练 · 非原图 OCR · 不作正式放行】当前提交为手填情景演练，正式结论保持 ambiguous（待真实高清补拍）；原图 OCR 复跑结果：${evalResult.verdict ?? "unsupported"}。`
              : evalResult.summary;

            db.prepare(`
              INSERT INTO audit_runs (
                run_id, has_original_run_id, case_key, submission_version, origin_ticket_id, source, raw_case_id,
                rule_namespace, rule_id, rule_version, execution_mode, is_scenario_drill, execution_status,
                verdict, summary, ocr_cache_scope, model_name, latency_ms,
                prompt_tokens, completion_tokens, raw_payload_json, created_at
              ) VALUES (?, 1, ?, ?, ?, ?, ?, 'o2', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)
            `).run(
              runId,
              c.case_key,
              subRow.submission_version,
              ticketId,
              isDrillSubmission ? "ops_controlled_sim" : "o2_live_rule_eval",
              c.raw_case_id,
              c.rule_id,
              c.rule_version,
              isDrillSubmission ? "scenario_drill_sim" : "o2_live_deterministic",
              isDrillSubmission ? 1 : 0,
              evalResult.execution_status,
              formalVerdict,
              formalSummary,
              ocrScope,
              latencyMs,
              JSON.stringify({
                ...evalResult,
                formal_verdict: formalVerdict,
                is_scenario_drill: isDrillSubmission,
                formal_release_allowed: !isDrillSubmission,
                ocr_cache_scope: ocrScope,
                origin_ticket_id: ticketId,
              }),
              createdAt,
            );

            const insertEv = db.prepare(`
              INSERT INTO evidence_items (
                evidence_id, run_id, case_key, submission_version, material_id, relative_path,
                page_index, role, face, sku_id, binding, bbox_json, quote, confidence, clarity_score, is_legible, evidence_origin
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            (evalResult.evidence || []).forEach((ev, idx) => {
              const conf = Math.max(Number(ev.confidence ?? 0), Number(ev.zoomConfidence ?? 0));
              insertEv.run(
                `ev_${runId.slice(-8)}_${idx + 1}`,
                runId,
                c.case_key,
                subRow.submission_version,
                ev.material_id || `mat_${idx + 1}`,
                ev.relative_path || "",
                ev.page_index ?? 1,
                ev.role || "package_photos",
                ev.face || null,
                ev.sku_id || c.sku_id,
                ev.binding || "MATCHED",
                JSON.stringify(ev.bbox || [0, 0, 1, 1]),
                ev.text || "",
                conf,
                conf,
                conf >= 0.65 && Boolean((ev.text || "").split(/[：:]/)[1]?.trim()) ? 1 : 0,
                "ocr_cached",
              );
            });
            if (isDrillSubmission && Array.isArray(subOcr.__manual_scenario_inputs)) {
              subOcr.__manual_scenario_inputs.forEach((mItem, idx) => {
                insertEv.run(
                  `ev_${runId.slice(-8)}_drill_${idx + 1}`,
                  runId,
                  c.case_key,
                  subRow.submission_version,
                  "MANUAL_SCENARIO_INPUT",
                  "",
                  0,
                  "manual_scenario_input",
                  mItem.face && mItem.face !== "unspecified" ? mItem.face : null,
                  mItem.sku_id || c.sku_id,
                  "UNVERIFIED",
                  JSON.stringify([0, 0, 0, 0]),
                  `【手填情景演练·非原图OCR】${mItem.text || ""}`,
                  0,
                  0,
                  0,
                  "manual_scenario_drill",
                );
              });
            }

            db.prepare("UPDATE tickets SET run_id = ?, current_verdict = ?, updated_at = ? WHERE ticket_id = ?").run(
              runId,
              formalVerdict,
              createdAt,
              ticketId,
            );

            logOpsEvent(db, {
              event_key: eventKey || `rerun_o2:${runId}`,
              event_type: "o2_rule_rerun",
              actor: body.actor || "ops_demo",
              ticket_id: ticketId,
              case_key: c.case_key,
              run_id: runId,
              duration_ms: latencyMs,
              payload: { rule: evalResult.key, status: evalResult.execution_status, verdict: evalResult.verdict, ocr_cache_scope: ocrScope },
              created_at: createdAt,
            });

            return {
              status: 200,
              payload: {
                run_id: runId,
                supported: SUPPORTED_O2_RULES.has(c.rule_id) && c.rule_version === "3.0",
                ocr_cache_scope: ocrScope,
                evaluation: evalResult,
                detail: getTicketDetail(db, ticketId),
              },
            };
          },
        });
        return sendJson(res, status, payload);
      }

      // Request targeted supplement (transaction-level idempotent + bound to ticket.submission_version!)
      const supMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/supplement$/);
      if (supMatch && req.method === "POST") {
        const ticketId = decodeURIComponent(supMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);

        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `POST /api/v1/ops/tickets/${ticketId}/supplement`,
          txFn: () => {
            const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
            if (!ticket) throw new HttpError(404, "Ticket not found");
            const auditCase = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(ticket.case_key);
            const supId = `SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
            const createdAt = nowIso();
            const items =
              Array.isArray(body.requested_items) && body.requested_items.length
                ? body.requested_items
                : ["请补拍同款商品清晰无反光原件（露出完整字段名与数值）"];
            const guidance =
              body.guidance_text ||
              `定向补件指引：请上传同一商品（SKU：${auditCase.sku_id}）的高清材料，严禁混传其他款式/货号图片。`;

            db.prepare(`
              INSERT INTO supplement_requests (
                supplement_id, ticket_id, case_key, from_submission_version, to_submission_version,
                requested_items_json, guidance_text, status, is_scenario_drill, submitted_sku_id,
                block_reason, created_by, created_at, resolved_at
              ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'requested', ?, NULL, NULL, ?, ?, NULL)
            `).run(
              supId,
              ticketId,
              ticket.case_key,
              ticket.submission_version,
              JSON.stringify(items),
              guidance,
              body.is_scenario_drill === false ? 0 : 1,
              body.actor || "ops_demo",
              createdAt,
            );
            db.prepare("UPDATE tickets SET status = 'awaiting_supplement', updated_at = ? WHERE ticket_id = ?").run(
              createdAt,
              ticketId,
            );
            logOpsEvent(db, {
              event_key: eventKey || `sup_req:${supId}`,
              event_type: "supplement_requested",
              actor: body.actor || "ops_demo",
              ticket_id: ticketId,
              case_key: ticket.case_key,
              run_id: ticket.run_id,
              payload: { supplement_id: supId, requested_items: items },
              created_at: createdAt,
            });
            return { status: 201, payload: { supplement_id: supId, detail: getTicketDetail(db, ticketId) } };
          },
        });
        return sendJson(res, status, payload);
      }

      // Submit supplement material & re-review (transaction-level idempotent + bound strictly to ticket.run_id & ticket.submission_version + hard Cross-SKU block!)
      const rereviewMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/rereview$/);
      if (rereviewMatch && req.method === "POST") {
        const ticketId = decodeURIComponent(rereviewMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);

        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `POST /api/v1/ops/tickets/${ticketId}/rereview`,
          txFn: () => {
            const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
            if (!ticket) throw new HttpError(404, "Ticket not found");
            const c = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(ticket.case_key);
            const prevSubRow = db
              .prepare("SELECT * FROM case_submissions WHERE case_key = ? AND submission_version = ?")
              .get(c.case_key, ticket.submission_version);
            const prevRun = db.prepare("SELECT * FROM audit_runs WHERE run_id = ?").get(ticket.run_id);
            if (!prevSubRow || !prevRun) {
              throw new HttpError(404, "Ticket submission or bound run not found");
            }

            const submittedSku = (body.submitted_sku_id || c.sku_id).trim();
            const isScenarioDrill = body.is_scenario_drill === false ? 0 : 1;
            const actor = body.actor || "ops_demo";
            const createdAt = nowIso();

            // HARD CROSS-SKU BLOCK! Never overwrite case verdict or merge foreign SKU material!
            if (submittedSku !== c.sku_id || body.binding === "CONFLICT") {
              const blockReason = `跨 SKU 材料阻断：提交材料归属 SKU（${submittedSku}）与当前案件 SKU（${c.sku_id}）不一致，禁止用于本案复审或覆盖原结论。`;
              const supId = `SUP-BLK-${randomUUID().slice(0, 8).toUpperCase()}`;
              db.prepare(`
                INSERT INTO supplement_requests (
                  supplement_id, ticket_id, case_key, from_submission_version, to_submission_version,
                  requested_items_json, guidance_text, status, is_scenario_drill, submitted_sku_id,
                  block_reason, created_by, created_at, resolved_at
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'blocked_cross_sku', ?, ?, ?, ?, ?, ?)
              `).run(
                supId,
                ticketId,
                c.case_key,
                prevSubRow.submission_version,
                JSON.stringify(["同款 SKU 一致性核验失败"]),
                body.note || "补件提交触发跨 SKU 拦截",
                isScenarioDrill,
                submittedSku,
                blockReason,
                actor,
                createdAt,
                createdAt,
              );
              db.prepare("UPDATE tickets SET status = 'pending_review', updated_at = ? WHERE ticket_id = ?").run(
                createdAt,
                ticketId,
              );
              logOpsEvent(db, {
                event_key: eventKey || `sup_block:${supId}`,
                event_type: "supplement_blocked_cross_sku",
                actor,
                ticket_id: ticketId,
                case_key: c.case_key,
                run_id: prevRun.run_id,
                payload: { expected_sku: c.sku_id, submitted_sku: submittedSku, block_reason: blockReason },
                created_at: createdAt,
              });
              return {
                status: 200,
                payload: {
                  blocked: true,
                  block_reason: blockReason,
                  detail: getTicketDetail(db, ticketId),
                },
              };
            }

            // Valid same-SKU supplement -> allocate next unique submission_version on case_key tagged to THIS ticket!
            // CRITICAL: When `supplement_ocr_text` is hand-typed in scenario drill mode (`isScenarioDrill === 1`),
            // DO NOT map hand-typed text onto the old image's relative_path/bbox and DO NOT allow formal PASS!
            const maxVer =
              db.prepare("SELECT COALESCE(MAX(submission_version), 1) AS m FROM case_submissions WHERE case_key = ?").get(c.case_key).m;
            const nextVersion = maxVer + 1;
            const prevMaterials = safeJsonParse(prevSubRow.materials_json, []);
            const prevOcr = safeJsonParse(prevSubRow.ocr_json, {});
            const decl = safeJsonParse(c.declaration_json, {});
            const nextMaterials = JSON.parse(JSON.stringify(prevMaterials));
            // Keep original image OCR intact in nextOcr (never overwrite old image OCR with hand-typed text!)
            const nextOcr = JSON.parse(JSON.stringify(prevOcr));
            const previewOcr = JSON.parse(JSON.stringify(prevOcr));

            const supText =
              typeof body.supplement_ocr_text === "string" && body.supplement_ocr_text.trim()
                ? body.supplement_ocr_text.trim()
                : null;
            const supFace = body.face || null;
            const supConf = typeof body.confidence === "number" ? body.confidence : 0.96;

            // Any hand-typed supplement without a new uploaded image file is strictly a manual scenario drill!
            const isManualScenarioDrill = isScenarioDrill === 1 || !body.new_material_file_path;

            if (supText && nextMaterials.length > 0) {
              const ctxMap = decl?.material_context || {};
              const targetMat =
                (supFace && nextMaterials.find((m) => (ctxMap[m.material_id]?.face_id || m.face) === supFace)) ||
                nextMaterials[nextMaterials.length - 1];
              const matPath = targetMat.relative_path;
              const lines = Array.isArray(previewOcr[matPath]) ? [...previewOcr[matPath]] : [];
              const fieldPrefix = supText.split(/[：:]/)[0]?.trim();
              const replacedIdx = lines.findIndex((l) => (l.text || "").split(/[：:]/)[0]?.trim() === fieldPrefix);
              const previewLine = {
                bbox: [0, 0, 0, 0],
                confidence: supConf,
                text: supText,
              };
              if (replacedIdx >= 0) lines[replacedIdx] = previewLine;
              else lines.push(previewLine);
              previewOcr[matPath] = lines;

              if (isManualScenarioDrill) {
                const existingManual = Array.isArray(nextOcr.__manual_scenario_inputs)
                  ? nextOcr.__manual_scenario_inputs
                  : [];
                nextOcr.__manual_scenario_inputs = [
                  ...existingManual,
                  {
                    text: supText,
                    face: supFace || "unspecified",
                    sku_id: submittedSku,
                    origin: "manual_scenario_drill",
                    note: "手填情景演练值，非原图 OCR，未绑定旧图片坐标",
                  },
                ];
              } else {
                nextOcr[matPath] = lines;
              }
            }

            const newRunId = isManualScenarioDrill
              ? `o2_drill_${randomUUID().slice(0, 12)}`
              : `o2_live_${randomUUID().slice(0, 12)}`;
            const started = performance.now();
            let previewResult;
            if (c.rule_namespace === "o2") {
              const unit = {
                audit_unit_id: c.raw_case_id,
                sample_id: c.sample_id,
                rule_id: c.rule_id,
                rule_version: c.rule_version,
                review_date: c.review_date,
                metadata: {
                  ...decl,
                  declared_model: body.updated_declared_model ?? decl?.declared_model,
                  material_context: (() => {
                    const ctx = { ...(decl?.material_context || {}) };
                    if (c.rule_id === "R041") {
                      for (const m of nextMaterials) {
                        ctx[m.material_id] = {
                          ...(ctx[m.material_id] || {}),
                          sku_id: c.sku_id,
                          binding: "MATCHED",
                        };
                      }
                    }
                    return ctx;
                  })(),
                },
                materials: nextMaterials,
              };
              previewResult = evaluateO2UnitLive(unit, previewOcr);
            } else {
              previewResult = {
                key: `${c.rule_namespace}/${c.rule_id}@${c.rule_version}`,
                execution_status: "ok",
                verdict: "UNCERTAIN",
                evidence: [],
                reason: "supplement_recorded_for_manual_or_kernel_rerun",
                summary: "已记录新补件提交版本，请触发内核复核或由人工审核员确认结论。",
              };
            }
            const latencyMs = Math.max(1, Math.round(performance.now() - started));

            // Formal verdict guard: hand-typed manual scenario drill NEVER turns into formal PASS!
            const formalVerdict = isManualScenarioDrill ? "ambiguous" : previewResult.verdict;
            const formalSummary = isManualScenarioDrill
              ? `【手填情景演练 · 非原图 OCR · 不作正式放行】手填情景值“${supText || "未填"}”，规则预演结果为 ${previewResult.verdict ?? "unsupported"}（${previewResult.summary}）；因无真实补拍原图 OCR，正式结论保持 ambiguous（待真实高清补拍）。`
              : `【补件复审】${previewResult.summary}`;

            const diff = {
              from_submission_version: prevSubRow.submission_version,
              to_submission_version: nextVersion,
              old_verdict: prevRun.verdict ?? null,
              new_verdict: formalVerdict,
              simulated_preview_verdict: previewResult.verdict,
              is_scenario_drill: Boolean(isManualScenarioDrill),
              formal_release_allowed: !isManualScenarioDrill,
              evidence_origin: isManualScenarioDrill ? "manual_scenario_drill" : "ocr_cached",
              supplement_ocr_text: supText,
              updated_declared_model: body.updated_declared_model ?? null,
            };

            db.prepare(`
              INSERT INTO case_submissions (
                submission_id, case_key, submission_version, submission_type, is_scenario_drill,
                origin_ticket_id, note, materials_json, ocr_json, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              `sub_${c.raw_case_id}_v${nextVersion}_${randomUUID().slice(0, 6)}`,
              c.case_key,
              nextVersion,
              isManualScenarioDrill ? "scenario_drill" : "supplement",
              isManualScenarioDrill ? 1 : 0,
              ticketId,
              body.note || (isManualScenarioDrill ? "【手填情景演练】未上传新原图，仅记录手填演练值，旧版原图与结论完整保留" : "商家补件新提交版本"),
              JSON.stringify(nextMaterials),
              JSON.stringify(nextOcr),
              actor,
              createdAt,
            );

            db.prepare("UPDATE audit_cases SET latest_submission_version = ?, updated_at = ? WHERE case_key = ?").run(
              nextVersion,
              createdAt,
              c.case_key,
            );

            db.prepare(`
              INSERT INTO audit_runs (
                run_id, has_original_run_id, case_key, submission_version, origin_ticket_id, source, raw_case_id,
                rule_namespace, rule_id, rule_version, execution_mode, is_scenario_drill, execution_status,
                verdict, summary, ocr_cache_scope, model_name, latency_ms,
                prompt_tokens, completion_tokens, raw_payload_json, created_at
              ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)
            `).run(
              newRunId,
              c.case_key,
              nextVersion,
              ticketId,
              isManualScenarioDrill ? "ops_controlled_sim" : "o2_live_rule_eval",
              c.raw_case_id,
              c.rule_namespace,
              c.rule_id,
              c.rule_version,
              isManualScenarioDrill ? "scenario_drill_sim" : "o2_live_deterministic",
              isManualScenarioDrill ? 1 : 0,
              previewResult.execution_status,
              formalVerdict,
              formalSummary,
              isManualScenarioDrill
                ? `manual_scenario_drill_v${nextVersion} (手填情景值·非原图OCR)`
                : `submission_v${nextVersion}_supplement_ocr`,
              latencyMs,
              JSON.stringify({
                key: previewResult.key,
                execution_status: previewResult.execution_status,
                formal_verdict: formalVerdict,
                simulated_preview_verdict: previewResult.verdict,
                is_scenario_drill: Boolean(isManualScenarioDrill),
                formal_release_allowed: !isManualScenarioDrill,
                manual_scenario_value: supText,
                preview_summary: previewResult.summary,
                diff,
                origin_ticket_id: ticketId,
              }),
              createdAt,
            );

            const insertEv = db.prepare(`
              INSERT INTO evidence_items (
                evidence_id, run_id, case_key, submission_version, material_id, relative_path,
                page_index, role, face, sku_id, binding, bbox_json, quote, confidence, clarity_score, is_legible, evidence_origin
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            if (isManualScenarioDrill) {
              // Copy original untouched OCR evidence from prevRun (if any) as ocr_cached, and store hand-typed value strictly as manual_scenario_drill WITHOUT binding to old image path/bbox!
              const prevEvidence = db
                .prepare("SELECT * FROM evidence_items WHERE run_id = ? AND case_key = ? AND evidence_origin <> 'manual_scenario_drill'")
                .all(prevRun.run_id, c.case_key);
              prevEvidence.forEach((ev, idx) => {
                insertEv.run(
                  `ev_${newRunId.slice(-8)}_orig_${idx + 1}`,
                  newRunId,
                  c.case_key,
                  nextVersion,
                  ev.material_id,
                  ev.relative_path,
                  ev.page_index,
                  ev.role,
                  ev.face,
                  ev.sku_id,
                  ev.binding,
                  ev.bbox_json,
                  ev.quote,
                  ev.confidence,
                  ev.clarity_score,
                  ev.is_legible,
                  ev.evidence_origin || "ocr_cached",
                );
              });
              if (supText) {
                insertEv.run(
                  `ev_${newRunId.slice(-8)}_drill_1`,
                  newRunId,
                  c.case_key,
                  nextVersion,
                  "MANUAL_SCENARIO_INPUT",
                  "", // NEVER map hand-typed scenario text to old original photo!
                  0,
                  "manual_scenario_input",
                  supFace || null,
                  submittedSku,
                  "UNVERIFIED",
                  JSON.stringify([0, 0, 0, 0]),
                  `【手填情景演练·非原图OCR】${supText}`,
                  0,
                  0,
                  0,
                  "manual_scenario_drill",
                );
              }
            } else {
              (previewResult.evidence || []).forEach((ev, idx) => {
                const conf = Math.max(Number(ev.confidence ?? 0), Number(ev.zoomConfidence ?? 0));
                insertEv.run(
                  `ev_${newRunId.slice(-8)}_${idx + 1}`,
                  newRunId,
                  c.case_key,
                  nextVersion,
                  ev.material_id || `mat_${idx + 1}`,
                  ev.relative_path || "",
                  ev.page_index ?? 1,
                  ev.role || "package_photos",
                  ev.face || null,
                  ev.sku_id || c.sku_id,
                  ev.binding || "MATCHED",
                  JSON.stringify(ev.bbox || [0, 0, 1, 1]),
                  ev.text || "",
                  conf,
                  conf,
                  conf >= 0.65 && Boolean((ev.text || "").split(/[：:]/)[1]?.trim()) ? 1 : 0,
                  "ocr_cached",
                );
              });
            }

            const openSup = db
              .prepare("SELECT supplement_id FROM supplement_requests WHERE ticket_id = ? AND status = 'requested' ORDER BY created_at DESC LIMIT 1")
              .get(ticketId);
            if (openSup) {
              db.prepare(`
                UPDATE supplement_requests
                SET status = 'rereviewed', to_submission_version = ?, submitted_sku_id = ?, resolved_at = ?
                WHERE supplement_id = ?
              `).run(nextVersion, submittedSku, createdAt, openSup.supplement_id);
            } else {
              db.prepare(`
                INSERT INTO supplement_requests (
                  supplement_id, ticket_id, case_key, from_submission_version, to_submission_version,
                  requested_items_json, guidance_text, status, is_scenario_drill, submitted_sku_id,
                  block_reason, created_by, created_at, resolved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'rereviewed', ?, ?, NULL, ?, ?, ?)
              `).run(
                `SUP-RR-${randomUUID().slice(0, 8).toUpperCase()}`,
                ticketId,
                c.case_key,
                prevSubRow.submission_version,
                nextVersion,
                JSON.stringify([supText || "补充高清原件"]),
                body.note || (isManualScenarioDrill ? "手填情景演练完成（不作正式放行，保留旧版本）" : "补件复审完成（保留旧版本）"),
                isManualScenarioDrill ? 1 : 0,
                submittedSku,
                actor,
                createdAt,
                createdAt,
              );
            }

            db.prepare(`
              UPDATE tickets
              SET run_id = ?, submission_version = ?, current_verdict = ?, status = 'pending_review', updated_at = ?
              WHERE ticket_id = ?
            `).run(newRunId, nextVersion, formalVerdict, createdAt, ticketId);

            logOpsEvent(db, {
              event_key: eventKey || `rereview:${newRunId}`,
              event_type: isManualScenarioDrill ? "scenario_drill_rereview_completed" : "rereview_completed",
              actor,
              ticket_id: ticketId,
              case_key: c.case_key,
              run_id: newRunId,
              duration_ms: latencyMs,
              payload: diff,
              created_at: createdAt,
            });

            return {
              status: 200,
              payload: {
                blocked: false,
                is_scenario_drill: Boolean(isManualScenarioDrill),
                formal_release_allowed: !isManualScenarioDrill,
                run_id: newRunId,
                diff,
                detail: getTicketDetail(db, ticketId),
              },
            };
          },
        });
        return sendJson(res, status, payload);
      }

      // Human Override (transaction-level idempotent + STRICT bound-run evidence validation + zero cross-case + no pass on unclear evidence!)
      const overrideMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/override$/);
      if (overrideMatch && req.method === "POST") {
        const ticketId = decodeURIComponent(overrideMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);

        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `POST /api/v1/ops/tickets/${ticketId}/override`,
          txFn: () => {
            const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId);
            if (!ticket) throw new HttpError(404, "Ticket not found");

            // Strict validation: rejects nonexistent/cross-case evidence_ids and blocks pass on unclear evidence BEFORE any DB write!
            const { citedIds } = validateOverrideInput(db, ticket, body);

            const overrideId = `OVR-${randomUUID().slice(0, 8).toUpperCase()}`;
            const createdAt = nowIso();
            const operator = body.operator || body.actor || "人工复核员";

            db.prepare(`
              INSERT INTO ticket_overrides (
                override_id, ticket_id, run_id, submission_version, old_verdict, new_verdict,
                reason, operator, evidence_ids_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              overrideId,
              ticketId,
              ticket.run_id,
              ticket.submission_version,
              ticket.current_verdict,
              body.new_verdict,
              body.reason.trim(),
              operator,
              JSON.stringify(citedIds),
              createdAt,
            );
            db.prepare("UPDATE tickets SET current_verdict = ?, updated_at = ? WHERE ticket_id = ?").run(
              body.new_verdict,
              createdAt,
              ticketId,
            );
            logOpsEvent(db, {
              event_key: eventKey || `override:${overrideId}`,
              event_type: "human_override",
              actor: operator,
              ticket_id: ticketId,
              case_key: ticket.case_key,
              run_id: ticket.run_id,
              payload: {
                old_verdict: ticket.current_verdict,
                new_verdict: body.new_verdict,
                reason: body.reason.trim(),
                evidence_ids: citedIds,
              },
              created_at: createdAt,
            });
            return { status: 201, payload: { override_id: overrideId, detail: getTicketDetail(db, ticketId) } };
          },
        });
        return sendJson(res, status, payload);
      }

      // Desensitized failure-case candidate export (strictly bound to ticket.run_id!)
      const exportCandMatch = pathname.match(/^\/api\/v1\/ops\/tickets\/([^/]+)\/export-candidate$/);
      if (exportCandMatch && req.method === "GET") {
        const ticketId = decodeURIComponent(exportCandMatch[1]);
        const detail = getTicketDetail(db, ticketId);
        if (!detail) throw new HttpError(404, "Ticket not found");
        const boundRun = detail.bound_run;
        if (!boundRun) throw new HttpError(404, `Bound run ${detail.ticket.run_id} not found`);
        const latestOverride = detail.overrides[0] || null;
        const candidate = {
          schema: "egagent.failure_candidate.v1",
          exported_at: nowIso(),
          desensitized: true,
          is_scenario_drill: Boolean(boundRun.is_scenario_drill),
          formal_release_allowed: !boundRun.is_scenario_drill,
          manual_scenario_warning: boundRun.is_scenario_drill
            ? "本候选来自手填情景演练（非原图 OCR），不可当作原图 OCR 引文或正式放行依据。"
            : null,
          governance_notice:
            "本候选仅供人工核实、分组去重并锁定预期后纳入修复集；导出操作不会自动修改生效规则（rules/）或保护清单（protected.json）。",
          run_trace: {
            run_id: boundRun.run_id,
            has_original_run_id: Boolean(boundRun.has_original_run_id),
            source: boundRun.source,
            execution_mode: boundRun.execution_mode,
            material_nature: isSyntheticHarnessCase(boundRun.raw_case_id)
              ? "synthetic_case_material"
              : boundRun.source === "o2_public_dev_replay" || boundRun.source === "o2_live_rule_eval"
              ? "o2_public_dev_material"
              : "controlled_or_external_material",
            is_scenario_drill: Boolean(boundRun.is_scenario_drill),
            formal_release_allowed: !boundRun.is_scenario_drill,
            manual_scenario_warning: boundRun.is_scenario_drill
              ? "本运行包含手填情景演练值（非原图 OCR），不可当作原图 OCR 引文或正式放行依据。"
              : null,
            execution_status: boundRun.execution_status,
            raw_case_id: boundRun.raw_case_id,
            submission_version: boundRun.submission_version,
            rule_key: `${boundRun.rule_namespace}/${boundRun.rule_id}@${boundRun.rule_version}`,
            original_run_verdict: boundRun.verdict,
            model_name: boundRun.model_name,
            latency_ms: boundRun.latency_ms,
          },
          human_override: latestOverride
            ? {
                override_id: latestOverride.override_id,
                old_verdict: latestOverride.old_verdict,
                new_verdict: latestOverride.new_verdict,
                reason: desensitizeText(latestOverride.reason),
                evidence_ids: latestOverride.evidence_ids,
                operator_role: "ops_reviewer_redacted",
                created_at: latestOverride.created_at,
              }
            : null,
          ticket_context: {
            ticket_id: detail.ticket.ticket_id,
            group_id: detail.ticket.group_id,
            is_simulated: Boolean(detail.ticket.is_simulated),
            issue_category: detail.ticket.issue_category,
            question_sanitized: desensitizeText(detail.ticket.merchant_question),
          },
          evidence_refs: (boundRun.evidence_items || []).map((e) => ({
            evidence_id: e.evidence_id,
            evidence_origin: e.evidence_origin || "ocr_cached",
            material_id: e.material_id,
            relative_path: e.relative_path,
            page_index: e.page_index,
            role: e.role,
            face: e.face,
            binding: e.binding,
            bbox: e.bbox,
            quote: desensitizeText(e.quote),
            confidence: e.confidence,
          })),
        };

        logOpsEvent(db, {
          event_key: `cand_export:${ticketId}:${boundRun.run_id}:${latestOverride?.override_id || "none"}`,
          event_type: "candidate_exported",
          actor: "ops_demo",
          ticket_id: ticketId,
          case_key: detail.ticket.case_key,
          run_id: boundRun.run_id,
          payload: { has_override: Boolean(latestOverride) },
        });
        return sendJson(res, 200, candidate);
      }

      // Proxy harness cases list for /ops live kernel runner
      if (req.method === "GET" && pathname === "/api/v1/ops/kernel/cases") {
        try {
          const resp = await fetch(`${harnessApiUrl}/api/v1/cases`, {
            signal: AbortSignal.timeout(8000),
            redirect: "error",
          });
          if (!resp.ok) throw new HttpError(502, `Harness /api/v1/cases returned HTTP ${resp.status}`);
          const data = await resp.json();
          return sendJson(res, 200, { available: true, harness_api_url: harnessApiUrl, ...data });
        } catch (err) {
          return sendJson(res, 200, {
            available: false,
            harness_api_url: harnessApiUrl,
            cases: [],
            error: `未连接到 pi-audit-harness (${harnessApiUrl})：${err?.message || "unreachable"}`,
          });
        }
      }

      // Trigger real pi-audit-harness run via HTTP and link to new ops ticket
      if (req.method === "POST" && pathname === "/api/v1/ops/kernel/run-and-link") {
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        if (eventKey) {
          const cached = db
            .prepare("SELECT endpoint, response_status, response_json FROM idempotency_keys WHERE event_key = ?")
            .get(eventKey);
          if (cached) {
            if (cached.endpoint !== "POST /api/v1/ops/kernel/run-and-link") {
              throw new HttpError(409, `event_key (${eventKey}) 已被其他接口使用`);
            }
            return sendJson(res, cached.response_status, { ...safeJsonParse(cached.response_json, {}), idempotent_replay: true });
          }
        }

        const caseId = body.case_id || "CASE-001";
        const ruleVersion = body.rule_version === "v1.0" ? "v1.0" : "v2.0";

        let casesPayload;
        try {
          const cResp = await fetch(`${harnessApiUrl}/api/v1/cases`, {
            signal: AbortSignal.timeout(8000),
            redirect: "error",
          });
          if (!cResp.ok) throw new Error(`HTTP ${cResp.status}`);
          casesPayload = await cResp.json();
        } catch (err) {
          throw new HttpError(503, `无法连接真实内核服务 ${harnessApiUrl}（请先启动 pi-audit-harness）：${err?.message}`);
        }

        const entry = (casesPayload.cases || []).find((c) => c.case_id === caseId);
        if (!entry) throw new HttpError(404, `Kernel case not found: ${caseId}`);
        const auditRequest = { ...entry.request, rule_version: ruleVersion };

        let auditResponse;
        try {
          const rResp = await fetch(`${harnessApiUrl}/api/v1/audit/run`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(auditRequest),
            signal: AbortSignal.timeout(25000),
            redirect: "error",
          });
          if (!rResp.ok) {
            const txt = await rResp.text().catch(() => "");
            throw new Error(`HTTP ${rResp.status} ${txt}`);
          }
          auditResponse = await rResp.json();
        } catch (err) {
          throw new HttpError(502, `调用真实内核 /api/v1/audit/run 失败：${err?.message}`);
        }

        const linked = persistHarnessRunAndCreateTicket(db, {
          auditRequest,
          auditResponse,
          merchantQuestion: body.merchant_question,
          actor: body.actor || "ops_demo",
          isSimulated: body.is_simulated,
        });
        const responsePayload = {
          ...linked,
          audit_response: auditResponse,
          detail: getTicketDetail(db, linked.ticket_id),
        };
        if (eventKey) {
          db.prepare(
            "INSERT OR IGNORE INTO idempotency_keys (event_key, endpoint, response_status, response_json, created_at) VALUES (?, ?, 201, ?, ?)",
          ).run(eventKey, "POST /api/v1/ops/kernel/run-and-link", JSON.stringify(responsePayload), nowIso());
        }
        return sendJson(res, 201, responsePayload);
      }

      // Link an already-executed real kernel run from original `/` Agent Workbench
      if (req.method === "POST" && pathname === "/api/v1/ops/kernel/link-existing") {
        const body = await readJson(req);
        if (!body.audit_request || !body.audit_response) {
          throw new HttpError(400, "Expected audit_request and audit_response");
        }
        const linked = persistHarnessRunAndCreateTicket(db, {
          auditRequest: body.audit_request,
          auditResponse: body.audit_response,
          merchantQuestion: body.merchant_question,
          actor: body.actor || "workbench_user",
          isSimulated: body.is_simulated,
        });
        return sendJson(res, 201, { ...linked, detail: getTicketDetail(db, linked.ticket_id) });
      }

      // Run Index list & immutable run_id reverse lookup (strictly ticket-bound!)
      if (req.method === "GET" && pathname === "/api/v1/ops/runs") {
        const source = urlObj.searchParams.get("source") || "all";
        const whereSql = source !== "all" ? "WHERE r.source = ?" : "";
        const params = source !== "all" ? [source] : [];
        const rows = db
          .prepare(`
            SELECT
              r.run_id, r.has_original_run_id, r.case_key, r.submission_version, r.origin_ticket_id, r.source,
              r.raw_case_id, r.rule_namespace, r.rule_id, r.rule_version,
              r.execution_mode, r.is_scenario_drill, r.execution_status, r.verdict, r.summary, r.ocr_cache_scope,
              r.model_name, r.latency_ms, r.prompt_tokens, r.completion_tokens, r.created_at,
              (SELECT COUNT(*) FROM evidence_items e WHERE e.run_id = r.run_id) AS evidence_count,
              (SELECT COUNT(*) FROM ticket_overrides o WHERE o.run_id = r.run_id) AS override_count,
              COALESCE(
                r.origin_ticket_id,
                (SELECT ticket_id FROM tickets t WHERE t.run_id = r.run_id ORDER BY t.created_at ASC LIMIT 1)
              ) AS linked_ticket_id
            FROM audit_runs r
            ${whereSql}
            ORDER BY CASE r.source WHEN 'harness_live_kernel' THEN 0 WHEN 'o2_live_rule_eval' THEN 1 ELSE 2 END, r.created_at DESC, r.rowid DESC
            LIMIT 200
          `)
          .all(...params);
        return sendJson(res, 200, { total: rows.length, runs: rows });
      }

      const runLookupMatch = pathname.match(/^\/api\/v1\/ops\/runs\/([^/]+)$/);
      if (runLookupMatch && req.method === "GET") {
        const runId = decodeURIComponent(runLookupMatch[1]);
        const run = db.prepare("SELECT * FROM audit_runs WHERE run_id = ?").get(runId);
        if (!run) throw new HttpError(404, `Run not found: ${runId}`);
        const auditCase = db.prepare("SELECT * FROM audit_cases WHERE case_key = ?").get(run.case_key);
        const evidence = db
          .prepare("SELECT * FROM evidence_items WHERE run_id = ? AND case_key = ? ORDER BY evidence_id")
          .all(runId, run.case_key)
          .map((e) => ({ ...e, bbox: safeJsonParse(e.bbox_json, [0, 0, 1, 1]) }));
        const linkedTickets = db
          .prepare(`
            SELECT DISTINCT t.ticket_id, t.status, t.current_verdict, t.issue_category, t.updated_at
            FROM tickets t
            LEFT JOIN ticket_overrides o ON o.ticket_id = t.ticket_id
            WHERE t.run_id = ? OR o.run_id = ? OR t.ticket_id = ?
          `)
          .all(runId, runId, run.origin_ticket_id || "");
        const overrides = db
          .prepare("SELECT * FROM ticket_overrides WHERE run_id = ? ORDER BY created_at DESC")
          .all(runId)
          .map((o) => ({ ...o, evidence_ids: safeJsonParse(o.evidence_ids_json, []) }));
        return sendJson(res, 200, {
          immutable_notice: "audit_runs 表为只追加记录，人工改判仅写入 ticket_overrides，绝不篡改原始运行结果。",
          run: { ...run, raw_payload: safeJsonParse(run.raw_payload_json, {}) },
          audit_case: auditCase ? { ...auditCase, declaration: safeJsonParse(auditCase.declaration_json, {}) } : null,
          evidence_items: evidence,
          linked_tickets: linkedTickets,
          human_overrides: overrides,
        });
      }

      // Requirements CRUD & ticket linking (idempotent create!)
      if (req.method === "GET" && pathname === "/api/v1/ops/requirements") {
        const rows = db.prepare("SELECT * FROM requirements ORDER BY priority, created_at DESC").all();
        const enriched = rows.map((r) => ({
          ...r,
          experiment_design: safeJsonParse(r.experiment_design_json, {}),
          linked_tickets: db
            .prepare(`
              SELECT t.ticket_id, t.issue_category, t.status, t.current_verdict, t.merchant_alias, t.is_simulated, c.rule_id
              FROM requirement_tickets rt
              INNER JOIN tickets t ON t.ticket_id = rt.ticket_id
              INNER JOIN audit_cases c ON c.case_key = t.case_key
              WHERE rt.req_id = ?
              ORDER BY t.ticket_id
            `)
            .all(r.req_id),
          linked_faqs: db.prepare("SELECT faq_id, title, status, version FROM faqs WHERE linked_req_id = ?").all(r.req_id),
        }));
        return sendJson(res, 200, { total: enriched.length, requirements: enriched });
      }

      if (req.method === "POST" && pathname === "/api/v1/ops/requirements") {
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: "POST /api/v1/ops/requirements",
          txFn: () => {
            if (!body.title || !body.problem_statement) {
              throw new HttpError(400, "Expected title and problem_statement");
            }
            const reqId = `REQ-${String(db.prepare("SELECT COUNT(*) AS c FROM requirements").get().c + 1).padStart(3, "0")}-${randomUUID().slice(0, 4).toUpperCase()}`;
            const createdAt = nowIso();
            db.prepare(`
              INSERT INTO requirements (
                req_id, title, problem_statement, priority, priority_basis, owner, status,
                acceptance_criteria, ui_guidance_preview, experiment_design_json, is_simulated_ranking,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              reqId,
              body.title.trim(),
              body.problem_statement.trim(),
              ["P0", "P1", "P2"].includes(body.priority) ? body.priority : "P1",
              body.priority_basis || "运营按去重工单与业务阻断程度评估（模拟排序单列）",
              body.owner || "AI 产品运营",
              body.status || "planned",
              body.acceptance_criteria || "明确前台引导文案，按商家分组观察 7 天同原因再次驳回率，不增加错放。",
              body.ui_guidance_preview || "待补充引导文案预览",
              JSON.stringify(body.experiment_design || {}),
              body.is_simulated_ranking === false ? 0 : 1,
              createdAt,
              createdAt,
            );
            for (const tid of Array.isArray(body.ticket_ids) ? body.ticket_ids : []) {
              db.prepare("INSERT OR IGNORE INTO requirement_tickets (req_id, ticket_id, linked_by, linked_at) VALUES (?, ?, ?, ?)").run(
                reqId,
                tid,
                body.actor || "ops_demo",
                createdAt,
              );
            }
            logOpsEvent(db, {
              event_key: eventKey || `req_create:${reqId}`,
              event_type: "req_created",
              actor: body.actor || "ops_demo",
              payload: { req_id: reqId, title: body.title, ticket_ids: body.ticket_ids || [] },
              created_at: createdAt,
            });
            return { status: 201, payload: { req_id: reqId } };
          },
        });
        return sendJson(res, status, payload);
      }

      const reqLinkMatch = pathname.match(/^\/api\/v1\/ops\/requirements\/([^/]+)\/link-tickets$/);
      if (reqLinkMatch && req.method === "POST") {
        const reqId = decodeURIComponent(reqLinkMatch[1]);
        const body = await readJson(req);
        const existing = db.prepare("SELECT req_id FROM requirements WHERE req_id = ?").get(reqId);
        if (!existing) throw new HttpError(404, "Requirement not found");
        const linkedAt = nowIso();
        const ids = Array.isArray(body.ticket_ids) ? body.ticket_ids : [];
        withTransaction(db, () => {
          for (const tid of ids) {
            db.prepare("INSERT OR IGNORE INTO requirement_tickets (req_id, ticket_id, linked_by, linked_at) VALUES (?, ?, ?, ?)").run(
              reqId,
              tid,
              body.actor || "ops_demo",
              linkedAt,
            );
          }
        });
        return sendJson(res, 200, { ok: true, req_id: reqId, linked_count: ids.length });
      }

      const reqPatchMatch = pathname.match(/^\/api\/v1\/ops\/requirements\/([^/]+)$/);
      if (reqPatchMatch && req.method === "PATCH") {
        const reqId = decodeURIComponent(reqPatchMatch[1]);
        const body = await readJson(req);
        const existing = db.prepare("SELECT * FROM requirements WHERE req_id = ?").get(reqId);
        if (!existing) throw new HttpError(404, "Requirement not found");
        db.prepare(`
          UPDATE requirements
          SET status = ?, priority = ?, owner = ?, ui_guidance_preview = ?, updated_at = ?
          WHERE req_id = ?
        `).run(
          body.status || existing.status,
          body.priority || existing.priority,
          body.owner || existing.owner,
          body.ui_guidance_preview ?? existing.ui_guidance_preview,
          nowIso(),
          reqId,
        );
        return sendJson(res, 200, db.prepare("SELECT * FROM requirements WHERE req_id = ?").get(reqId));
      }

      // FAQs (human approval required + idempotent create/approve)
      if (req.method === "GET" && pathname === "/api/v1/ops/faqs") {
        const faqs = db.prepare("SELECT * FROM faqs ORDER BY status ASC, updated_at DESC").all();
        return sendJson(res, 200, { total: faqs.length, faqs });
      }

      if (req.method === "POST" && pathname === "/api/v1/ops/faqs") {
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: "POST /api/v1/ops/faqs",
          txFn: () => {
            if (!body.title || !body.answer_markdown || !body.scope || !body.evidence_basis) {
              throw new HttpError(400, "Expected title, answer_markdown, scope, and evidence_basis");
            }
            const faqId = `FAQ-${(body.rule_id || "GEN").toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
            const createdAt = nowIso();
            const approved = Boolean(body.approve_now && body.approved_by);
            db.prepare(`
              INSERT INTO faqs (
                faq_id, title, rule_namespace, rule_id, rule_version, scope, exceptions,
                evidence_basis, answer_markdown, status, version, approved_by, approved_at,
                linked_req_id, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
            `).run(
              faqId,
              body.title.trim(),
              body.rule_namespace || "o2",
              body.rule_id || "R010",
              body.rule_version || "3.0",
              body.scope.trim(),
              (body.exceptions || "证据模糊或归属不明时转人工复核，不得猜值。").trim(),
              body.evidence_basis.trim(),
              body.answer_markdown.trim(),
              approved ? "approved" : "draft",
              approved ? body.approved_by : null,
              approved ? createdAt : null,
              body.linked_req_id || null,
              createdAt,
              createdAt,
            );
            logOpsEvent(db, {
              event_key: eventKey || `faq_create:${faqId}`,
              event_type: approved ? "faq_approved" : "faq_created",
              actor: body.approved_by || body.actor || "ops_demo",
              payload: { faq_id: faqId, title: body.title, status: approved ? "approved" : "draft" },
              created_at: createdAt,
            });
            return { status: 201, payload: db.prepare("SELECT * FROM faqs WHERE faq_id = ?").get(faqId) };
          },
        });
        return sendJson(res, status, payload);
      }

      const faqPatchMatch = pathname.match(/^\/api\/v1\/ops\/faqs\/([^/]+)$/);
      if (faqPatchMatch && req.method === "PATCH") {
        const faqId = decodeURIComponent(faqPatchMatch[1]);
        const body = await readJson(req);
        const eventKey = extractEventKey(req, body);
        const { status, payload } = runIdempotentTx(db, {
          eventKey,
          endpoint: `PATCH /api/v1/ops/faqs/${faqId}`,
          txFn: () => {
            const existing = db.prepare("SELECT * FROM faqs WHERE faq_id = ?").get(faqId);
            if (!existing) throw new HttpError(404, "FAQ not found");
            const updatedAt = nowIso();
            if (body.action === "approve") {
              const approver = body.approved_by || body.actor || "运营负责人（人工审批）";
              db.prepare(`
                UPDATE faqs SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ? WHERE faq_id = ?
              `).run(approver, updatedAt, updatedAt, faqId);
              logOpsEvent(db, {
                event_key: eventKey || `faq_approve:${faqId}:${existing.version}`,
                event_type: "faq_approved",
                actor: approver,
                payload: { faq_id: faqId },
                created_at: updatedAt,
              });
            } else {
              db.prepare(`
                UPDATE faqs
                SET title = ?, scope = ?, exceptions = ?, answer_markdown = ?, version = version + 1, updated_at = ?
                WHERE faq_id = ?
              `).run(
                body.title ?? existing.title,
                body.scope ?? existing.scope,
                body.exceptions ?? existing.exceptions,
                body.answer_markdown ?? existing.answer_markdown,
                updatedAt,
                faqId,
              );
            }
            return { status: 200, payload: db.prepare("SELECT * FROM faqs WHERE faq_id = ?").get(faqId) };
          },
        });
        return sendJson(res, status, payload);
      }

      // Analytics (SQL KPI cards + drilldown + 6 standalone SQL queries + ESCI summary)
      if (req.method === "GET" && pathname === "/api/v1/ops/analytics") {
        const source = urlObj.searchParams.get("source") || "all";
        const excludeSimulated =
          urlObj.searchParams.get("exclude_simulated") === "1" ||
          urlObj.searchParams.get("exclude_simulated") === "true";
        const week = urlObj.searchParams.get("week") || "all";
        const bundle = buildAnalyticsBundle(db, { source, excludeSimulated, week });
        return sendJson(res, 200, bundle);
      }

      // Weekly Report Skill
      if (req.method === "POST" && pathname === "/api/v1/ops/skills/weekly-report") {
        const body = await readJson(req);
        const bundle = buildAnalyticsBundle(db, {
          source: body.source || "all",
          excludeSimulated: Boolean(body.exclude_simulated),
          week: body.week || "all",
        });
        const result = runWeeklyReportSkill(db, {
          analyticsBundle: bundle,
          scopeLabel: body.scope_label || bundle.period_label,
          requestedMode: body.mode || "template",
          actor: body.actor || "ops_demo",
        });
        logOpsEvent(db, {
          event_key: body.event_key || `weekly:${result.skill_run_id}`,
          event_type: "weekly_report_generated",
          actor: body.actor || "ops_demo",
          duration_ms: result.latency_ms,
          payload: { scope: bundle.period_label, verified: result.output.all_numbers_verified },
        });
        return sendJson(res, 200, result);
      }

      // Excel workbook download (.xlsx with real Excel formulas!)
      if (req.method === "GET" && pathname === "/api/v1/ops/exports/report.xlsx") {
        const wb = buildOpsExcelWorkbook(db);
        logOpsEvent(db, {
          event_key: `excel_export:${new Date().toISOString().slice(0, 16)}:${wb.ticket_rows}`,
          event_type: "excel_exported",
          actor: "ops_demo",
          payload: { sheets: wb.sheet_names, ticket_rows: wb.ticket_rows, sku_rows: wb.sku_rows },
        });
        res.writeHead(200, {
          ...corsHeaders,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="egagent_ops_report.xlsx"',
          "Content-Length": wb.buffer.length,
          "Cache-Control": "no-store",
        });
        res.end(wb.buffer);
        return;
      }

      return sendJson(res, 404, { error: `Ops route not found: ${pathname}` });
    } catch (err) {
      if (err instanceof HttpError) {
        return sendJson(res, err.status, { error: err.message });
      }
      console.error("[ops-api] error:", err);
      return sendJson(res, 500, { error: err?.message || "Internal ops-api error" });
    }
  });

  server.on("close", () => {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  });

  return { server, db, dbPath };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const host = process.env.OPS_HOST || "127.0.0.1";
  const port = Number(process.env.OPS_PORT || 8010);
  const { server, dbPath } = createOpsServer();
  server.listen(port, host, () => {
    console.log(`[egagent-ops-api] listening on http://${host}:${port} (db: ${dbPath})`);
  });
}
