import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openOpsDb, REPO_ROOT } from "../src/db.mjs";
import { importInitialData } from "../src/importer.mjs";
import {
  checkWeightWithinOnePercent,
  evaluateO2UnitLive,
  parseMicroGrams,
  validBatchNumber,
} from "../src/o2Evaluator.mjs";
import { runTicketTriageSkill, runWeeklyReportSkill } from "../src/skills.mjs";
import { buildAnalyticsBundle } from "../src/reports.mjs";
import { buildOpsExcelWorkbook } from "../src/excel.mjs";
import { createOpsServer } from "../src/server.mjs";

function tempDbPath(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `egagent-ops-test-${label}-`));
  return { dir, dbPath: path.join(dir, "ops.sqlite") };
}

test("A1: idempotent O2 64-unit import & strict isolation from references and apparel B001", () => {
  const { dir, dbPath } = tempDbPath("idempotent");
  try {
    const { db } = openOpsDb(dbPath);
    const first = importInitialData(db);
    assert.equal(first.o2_units_total, 64);
    assert.equal(first.o2_supported_ok, 16);
    assert.equal(first.o2_unsupported, 48);
    assert.equal(first.o2_errors, 0);
    assert.ok(first.tickets_seeded >= 24);

    const countBefore = {
      cases: db.prepare("SELECT COUNT(*) AS c FROM audit_cases").get().c,
      runs: db.prepare("SELECT COUNT(*) AS c FROM audit_runs").get().c,
      tickets: db.prepare("SELECT COUNT(*) AS c FROM tickets").get().c,
      evidence: db.prepare("SELECT COUNT(*) AS c FROM evidence_items").get().c,
    };

    const second = importInitialData(db);
    assert.equal(second.tickets_seeded, 0);
    const countAfter = {
      cases: db.prepare("SELECT COUNT(*) AS c FROM audit_cases").get().c,
      runs: db.prepare("SELECT COUNT(*) AS c FROM audit_runs").get().c,
      tickets: db.prepare("SELECT COUNT(*) AS c FROM tickets").get().c,
      evidence: db.prepare("SELECT COUNT(*) AS c FROM evidence_items").get().c,
    };
    assert.deepEqual(countAfter, countBefore);

    const o2B001 = db.prepare("SELECT * FROM rules_catalog WHERE rule_key = 'o2/B001@3.0'").get();
    const harnessB001 = db.prepare("SELECT * FROM rules_catalog WHERE rule_key = 'harness/B001@v2.0'").get();
    assert.equal(o2B001.is_supported, 0);
    assert.equal(harnessB001.is_supported, 1);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("A2: deterministic O2 4-rule edge boundaries (leap year, 1% weight, cross-SKU, withdrawal<issued, unsupported B001)", () => {
  assert.equal(validBatchNumber("20320229-753"), true);
  assert.equal(validBatchNumber("20310229-753"), false);
  assert.equal(validBatchNumber("20320229-75"), false);

  assert.equal(checkWeightWithinOnePercent(parseMicroGrams("1 kg"), parseMicroGrams("990 g")), true);
  assert.equal(checkWeightWithinOnePercent(parseMicroGrams("1 kg"), parseMicroGrams("989 g")), false);

  const b001Res = evaluateO2UnitLive(
    { audit_unit_id: "u_b001", rule_id: "B001", rule_version: "3.0", metadata: {}, materials: [] },
    {},
  );
  assert.equal(b001Res.execution_status, "unsupported");
  assert.equal(b001Res.verdict, null);

  const r041Cross = evaluateO2UnitLive(
    {
      audit_unit_id: "u_r041",
      rule_id: "R041",
      rule_version: "3.0",
      metadata: {
        material_context: {
          m1: { face_id: "front", sku_id: "SKU-A", binding: "MATCHED" },
          m2: { face_id: "back", sku_id: "SKU-B", binding: "MATCHED" },
        },
      },
      materials: [
        { material_id: "m1", role: "package_photos", relative_path: "f.png", page_index: 1 },
        { material_id: "m2", role: "package_photos", relative_path: "b.png", page_index: 1 },
      ],
    },
    {
      "f.png": [{ bbox: [0, 0, 1, 1], confidence: 1, text: "标称重量：750g" }],
      "b.png": [{ bbox: [0, 0, 1, 1], confidence: 1, text: "标称重量：750g" }],
    },
  );
  assert.equal(r041Cross.verdict, "ambiguous");

  const r048Inv = evaluateO2UnitLive(
    {
      audit_unit_id: "u_r048",
      rule_id: "R048",
      rule_version: "3.0",
      review_date: "2029-06-01",
      metadata: { withdrawal_date: "2028-12-31", material_context: { m1: { face_id: "front" } } },
      materials: [{ material_id: "m1", role: "certificate_pages", relative_path: "c.png", page_index: 1 }],
    },
    {
      "c.png": [
        { bbox: [0, 0, 1, 1], confidence: 1, text: "签发日：2029-01-01" },
        { bbox: [0, 0, 1, 1], confidence: 1, text: "有效起始日：2029-01-01" },
        { bbox: [0, 0, 1, 1], confidence: 1, text: "有效截止日：2029-12-31" },
      ],
    },
  );
  assert.equal(r048Inv.verdict, "ambiguous");
});

test("C1: Triage Skill prompt-injection block, cross-case citation veto, and weekly zero-denominator guard", async () => {
  const { dir, dbPath } = tempDbPath("skills");
  try {
    const { db } = openOpsDb(dbPath);
    importInitialData(db);

    const inj = await runTicketTriageSkill(db, { ticketId: "TKT-EDGE-001", requestedMode: "template" });
    assert.equal(inj.execution_mode, "template_fallback");
    assert.equal(inj.model_name, null);
    assert.equal(inj.output.recommended_action, "escalate_human");

    const vetoed = await runTicketTriageSkill(db, {
      ticketId: "TKT-R010-001",
      requestedMode: "model",
      injectedModelOutput: {
        category: "主型号问题",
        cited_evidence_ids: ["ev_FOREIGN_CASE_999"],
        missing_items: [],
        recommended_action: "reply_with_evidence",
        priority_suggestion: "P1_HIGH",
        root_cause_hypothesis: "hallucinated citation",
        draft_reply: "假装引用了其他案件的证据。",
      },
    });
    assert.equal(vetoed.status, "vetoed_to_human");
    assert.equal(vetoed.citation_check_passed, false);
    assert.equal(vetoed.output.recommended_action, "escalate_human");

    const emptyBundle = buildAnalyticsBundle(db, { week: "2026-W01" });
    const weekly = runWeeklyReportSkill(db, { analyticsBundle: emptyBundle });
    assert.equal(weekly.output.all_numbers_verified, true);
    assert.match(weekly.output.markdown, /分母为 0/);
    assert.match(weekly.output.markdown, /N\/A/);

    const wb = buildOpsExcelWorkbook(db);
    assert.equal(wb.sheet_names.length, 5);
    assert.ok(wb.buffer.length > 5000);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NEGATIVE-1: transaction-level idempotency blocks duplicate business writes for reopen, supplement, override, and cross-endpoint key reuse", async () => {
  const { dir, dbPath } = tempDbPath("idem-neg");
  const { server, db } = createOpsServer({ dbPath });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Reopen twice with same event_key -> reopen_count must be 1, NOT 2!
    const reopenKey = "qa-reopen-key-001";
    const r1 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reopen", reason: "测试重复重开", event_key: reopenKey }),
    });
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.ticket.reopen_count, 1);

    const r2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reopen", reason: "测试重复重开", event_key: reopenKey }),
    });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.idempotent_replay, true);
    assert.equal(d2.ticket.reopen_count, 1);
    assert.equal(db.prepare("SELECT reopen_count FROM tickets WHERE ticket_id = 'TKT-R010-001'").get().reopen_count, 1);

    // 2. Supplement twice with same event_key -> only 1 supplement_requests row!
    const supKey = "qa-sup-key-001";
    const s1 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/supplement`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requested_items: ["补拍主型号"], guidance_text: "请清晰补拍", event_key: supKey }),
    });
    assert.equal(s1.status, 201);
    const sd1 = await s1.json();

    const s2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/supplement`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requested_items: ["补拍主型号"], guidance_text: "请清晰补拍", event_key: supKey }),
    });
    assert.equal(s2.status, 201);
    const sd2 = await s2.json();
    assert.equal(sd2.idempotent_replay, true);
    assert.equal(sd2.supplement_id, sd1.supplement_id);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM supplement_requests WHERE ticket_id = 'TKT-R010-001'").get().c, 1);

    // 3. Override twice with same event_key -> only 1 ticket_overrides row!
    const ovKey = "qa-ov-key-001";
    const evIds = d1.bound_run.evidence_items.map((e) => e.evidence_id);
    const o1 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "ambiguous", reason: "重复点击测试", evidence_ids: evIds, event_key: ovKey }),
    });
    assert.equal(o1.status, 201);
    const od1 = await o1.json();

    const o2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "ambiguous", reason: "重复点击测试", evidence_ids: evIds, event_key: ovKey }),
    });
    assert.equal(o2.status, 201);
    const od2 = await o2.json();
    assert.equal(od2.idempotent_replay, true);
    assert.equal(od2.override_id, od1.override_id);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R010-001'").get().c, 1);

    // 4. Reusing event_key on a DIFFERENT endpoint must return 409 Conflict and not write!
    const conflict = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/supplement`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requested_items: ["复用冲突"], guidance_text: "冲突", event_key: reopenKey }),
    });
    assert.equal(conflict.status, 409);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM supplement_requests WHERE ticket_id = 'TKT-R010-001'").get().c, 1);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NEGATIVE-2: override strictly rejects nonexistent/cross-case evidence_ids and blocks PASS on unclear/missing/unsupported evidence with zero DB writes", async () => {
  const { dir, dbPath } = tempDbPath("override-neg");
  const { server, db } = createOpsServer({ dbPath });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const r014Detail = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R014-001`)).json();
    const foreignEvidenceId = r014Detail.bound_run.evidence_items[0].evidence_id;

    // 1. Nonexistent evidence_id -> 400, zero writes!
    const bad1 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "伪造证据ID", evidence_ids: ["ev_NONEXISTENT_999"], event_key: "neg-ov-1" }),
    });
    assert.equal(bad1.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R010-001'").get().c, 0);
    assert.equal(db.prepare("SELECT current_verdict FROM tickets WHERE ticket_id = 'TKT-R010-001'").get().current_verdict, "reject");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM idempotency_keys WHERE event_key = 'neg-ov-1'").get().c, 0);

    // 2. Cross-case evidence_id (belonging to TKT-R014-001) -> 400, zero writes!
    const bad2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "跨案引用", evidence_ids: [foreignEvidenceId], event_key: "neg-ov-2" }),
    });
    assert.equal(bad2.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R010-001'").get().c, 0);
    assert.equal(db.prepare("SELECT current_verdict FROM tickets WHERE ticket_id = 'TKT-R010-001'").get().current_verdict, "reject");

    // 3. Empty evidence_ids for decisive PASS -> 400, zero writes!
    const bad3 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "无证据直接放行", evidence_ids: [] }),
    });
    assert.equal(bad3.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R010-001'").get().c, 0);

    // 4. Blurry/low-confidence evidence (TKT-R010-003 conf=0.50) cannot override to pass!
    const r010Blurry = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003`)).json();
    const bad4 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        new_verdict: "pass",
        reason: "尝试对模糊主型号直接放行",
        evidence_ids: r010Blurry.bound_run.evidence_items.map((e) => e.evidence_id),
      }),
    });
    assert.equal(bad4.status, 400);
    assert.equal(db.prepare("SELECT current_verdict FROM tickets WHERE ticket_id = 'TKT-R010-003'").get().current_verdict, "ambiguous");

    // 5. Partial clear + blurry back (TKT-R041-001: front 1.0, back 0.50) cannot override to pass even citing only front!
    const r041Dual = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R041-001`)).json();
    const frontOnlyId = r041Dual.bound_run.evidence_items.find((e) => e.face === "front").evidence_id;
    const bad5 = await fetch(`${base}/api/v1/ops/tickets/TKT-R041-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "只看正面忽略模糊背面放行", evidence_ids: [frontOnlyId] }),
    });
    assert.equal(bad5.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R041-001'").get().c, 0);

    // 6. Unsupported O2 desktop lamp B001 (TKT-EDGE-004) cannot override to pass!
    const bad6 = await fetch(`${base}/api/v1/ops/tickets/TKT-EDGE-004/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "未支持规则尝试强行放行", evidence_ids: [] }),
    });
    assert.equal(bad6.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-EDGE-004'").get().c, 0);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NEGATIVE-3: multiple tickets sharing case_key NEVER leak another ticket's latest run or submission", async () => {
  const { dir, dbPath } = tempDbPath("shared-case-iso");
  const { server } = createOpsServer({ dbPath });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // TKT-R010-001 and TKT-R010-002 share the exact same case_key!
    const before1 = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001`)).json();
    const before2 = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-002`)).json();
    assert.equal(before1.ticket.case_key, before2.ticket.case_key);
    const origRunId = before1.ticket.run_id;

    // Ticket 2 performs a hand-typed scenario drill rereview that creates a new submission v2 and drill run!
    // Formal verdict MUST stay ambiguous (never formal pass without real new photo OCR), while preview shows pass.
    const rr2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-002/rereview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submitted_sku_id: before2.audit_case.sku_id,
        supplement_ocr_text: "主型号：EDU-753",
        face: "front",
        confidence: 0.98,
        event_key: "iso-tkt2-rereview",
      }),
    });
    assert.equal(rr2.status, 200);
    const rr2Data = await rr2.json();
    assert.equal(rr2Data.blocked, false);
    assert.equal(rr2Data.is_scenario_drill, true);
    assert.equal(rr2Data.formal_release_allowed, false);
    assert.equal(rr2Data.detail.ticket.current_verdict, "ambiguous");
    assert.equal(rr2Data.diff.simulated_preview_verdict, "pass");
    const tkt2NewRunId = rr2Data.run_id;
    const tkt2EvidenceId = rr2Data.detail.bound_run.evidence_items[0].evidence_id;

    // Now inspect Ticket 1: MUST NOT see Ticket 2's run or v2 submission!
    const after1 = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001`)).json();
    assert.equal(after1.ticket.run_id, origRunId);
    assert.equal(after1.ticket.submission_version, 1);
    assert.equal(after1.bound_run.run_id, origRunId);
    assert.equal(after1.bound_run.verdict, "reject");
    assert.ok(!after1.runs.some((r) => r.run_id === tkt2NewRunId), "Ticket 1 must not see Ticket 2's run");
    assert.equal(after1.submissions.length, 1, "Ticket 1 must not see Ticket 2's v2 submission");

    // Rerunning rule on Ticket 1 must evaluate Ticket 1's OWN v1 (reject), NOT Ticket 2's v2 (pass)!
    const rerun1 = await (
      await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/rerun-rule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_key: "iso-tkt1-rerun" }),
      })
    ).json();
    assert.equal(rerun1.evaluation.verdict, "reject");

    // Trying to override Ticket 1 using Ticket 2's new run evidence_id must be REJECTED HTTP 400!
    const crossRunOv = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-001/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        new_verdict: "pass",
        reason: "尝试借用同 case 另一工单的新运行证据",
        evidence_ids: [tkt2EvidenceId],
      }),
    });
    assert.equal(crossRunOv.status, 400);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("B+D+T08: HTTP API end-to-end with real pi-audit-harness run, supplement cross-SKU block, immutable run_id lookup, and desensitized export", async () => {
  const { dir, dbPath } = tempDbPath("e2e");
  const { createHarnessServer } = await import(
    path.join(REPO_ROOT, "packages", "pi-audit-harness", "dist", "src", "server.js")
  );
  const harnessServer = createHarnessServer(REPO_ROOT, { deterministic: true });
  await new Promise((resolve) => harnessServer.listen(0, "127.0.0.1", resolve));
  const harnessPort = harnessServer.address().port;

  const { server: opsServer } = createOpsServer({
    dbPath,
    harnessApiUrl: `http://127.0.0.1:${harnessPort}`,
  });
  await new Promise((resolve) => opsServer.listen(0, "127.0.0.1", resolve));
  const opsBase = `http://127.0.0.1:${opsServer.address().port}`;

  try {
    // 1. Real pi-audit-harness execution linked to ops ticket
    // CASE-001 uses synthetic material -> MUST preserve real execution_mode ('pi_harness_live')
    // while marking linked ticket is_simulated = 1 so it is NEVER counted under "仅看真实非模拟数据"!
    const runLinkResp = await fetch(`${opsBase}/api/v1/ops/kernel/run-and-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id: "CASE-001", rule_version: "v2.0" }),
    });
    assert.equal(runLinkResp.status, 201);
    const linked = await runLinkResp.json();
    assert.match(linked.run_id, /^pi_harness_/);
    assert.equal(linked.execution_mode, "pi_harness_live");
    assert.equal(linked.is_simulated, true);
    assert.equal(linked.material_nature, "synthetic_case_material");
    assert.equal(linked.audit_response.overall_verdict, "REJECT");
    assert.equal(linked.detail.bound_run.execution_mode, "pi_harness_live");
    assert.equal(linked.detail.bound_run.source, "harness_live_kernel");
    assert.equal(linked.detail.ticket.is_simulated, 1);
    const boundEvIds = linked.detail.bound_run.evidence_items.map((e) => e.evidence_id);
    assert.ok(boundEvIds.length >= 1);

    // 1b. "仅看真实非模拟数据 (exclude_simulated=1)" MUST exclude CASE-001 synthetic drill ticket (0 real tickets!),
    // while STILL retaining real kernel execution count (M06 = 1) and pi_harness_live in SQL 01 / weekly report!
    const realOnlyAnalytics = await (
      await fetch(`${opsBase}/api/v1/ops/analytics?exclude_simulated=1`)
    ).json();
    assert.equal(realOnlyAnalytics.scoped_ticket_count, 0);
    assert.equal(realOnlyAnalytics.data_split_summary.real_non_sim.total_tickets, 0);
    assert.equal(realOnlyAnalytics.data_split_summary.harness_live_runs, 1);
    const m06 = realOnlyAnalytics.kpi_cards.find((k) => k.metric_id === "M06_KERNEL_RUNS");
    assert.equal(m06.value, 1);
    const sql01AfterKernel = realOnlyAnalytics.standalone_sql["01_coverage_by_source_rule"].rows;
    assert.ok(
      sql01AfterKernel.some(
        (r) => r.stat_bucket === "真实内核执行（合成样本联调）" && r.source === "harness_live_kernel" && r.total_units === 1,
      ),
    );
    const sql04AfterKernel = realOnlyAnalytics.standalone_sql["04_draft_adoption_and_latency"].rows;
    assert.ok(
      sql04AfterKernel.every((r) => r.is_simulated === 1),
      "CASE-001 synthetic linked ticket must NOT appear under is_simulated=0 in SQL 04",
    );
    const weeklyAfterKernel = await (
      await fetch(`${opsBase}/api/v1/ops/skills/weekly-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    ).json();
    assert.match(weeklyAfterKernel.output.markdown, /真实非模拟业务工单分母为 0（N\/A）/);
    assert.match(weeklyAfterKernel.output.markdown, /execution_mode=pi_harness_live/);

    // 2. Human override on linked ticket MUST NOT alter original audit_runs record!
    const ovResp = await fetch(`${opsBase}/api/v1/ops/tickets/${linked.ticket_id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        new_verdict: "UNCERTAIN",
        reason: "人工复核记录测试：手机 13800138000 邮箱 test@example.com 需脱敏",
        operator: "测试复核员",
        evidence_ids: boundEvIds,
      }),
    });
    assert.equal(ovResp.status, 201);

    // 3. Immutable reverse lookup by run_id proves original verdict stays REJECT
    const lookupResp = await fetch(`${opsBase}/api/v1/ops/runs/${linked.run_id}`);
    assert.equal(lookupResp.status, 200);
    const lookup = await lookupResp.json();
    assert.equal(lookup.run.verdict, "REJECT");
    assert.equal(lookup.run.has_original_run_id, 1);
    assert.equal(lookup.human_overrides.length, 1);
    assert.equal(lookup.human_overrides[0].new_verdict, "UNCERTAIN");

    // 4. Desensitized failure-case candidate export strips PII
    const candResp = await fetch(`${opsBase}/api/v1/ops/tickets/${linked.ticket_id}/export-candidate`);
    assert.equal(candResp.status, 200);
    const cand = await candResp.json();
    assert.equal(cand.desensitized, true);
    assert.equal(cand.run_trace.run_id, linked.run_id);
    assert.equal(cand.run_trace.original_run_verdict, "REJECT");
    assert.ok(!JSON.stringify(cand).includes("13800138000"));
    assert.ok(!JSON.stringify(cand).includes("test@example.com"));

    // 5. Supplement cross-SKU hard block & valid same-SKU v1 -> v2 re-review on R041
    const blkResp = await fetch(`${opsBase}/api/v1/ops/tickets/TKT-R041-001/rereview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ submitted_sku_id: "SKU-WRONG-999", supplement_ocr_text: "标称重量：745g", face: "back" }),
    });
    const blk = await blkResp.json();
    assert.equal(blk.blocked, true);

    const okSupResp = await fetch(`${opsBase}/api/v1/ops/tickets/TKT-R041-001/rereview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submitted_sku_id: blk.detail.audit_case.sku_id,
        supplement_ocr_text: "标称重量：745g",
        face: "back",
        confidence: 0.96,
      }),
    });
    const okSup = await okSupResp.json();
    assert.equal(okSup.blocked, false);
    assert.equal(okSup.is_scenario_drill, true);
    assert.equal(okSup.formal_release_allowed, false);
    assert.equal(okSup.detail.submissions.length, 2);
    assert.equal(okSup.diff.old_verdict, "ambiguous");
    assert.equal(okSup.diff.new_verdict, "ambiguous");
    assert.equal(okSup.diff.simulated_preview_verdict, "pass");

    // 6. Excel download endpoint works
    const xlsxResp = await fetch(`${opsBase}/api/v1/ops/exports/report.xlsx`);
    assert.equal(xlsxResp.status, 200);
    const xlsxBuf = Buffer.from(await xlsxResp.arrayBuffer());
    assert.equal(xlsxBuf[0], 0x50);
    assert.equal(xlsxBuf[1], 0x4b);
  } finally {
    await new Promise((r) => opsServer.close(r));
    await new Promise((r) => harnessServer.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NEGATIVE-4: TKT-R010-003 manual scenario drill stays ambiguous, never maps onto old image, blocks triage/override release, and separates baseline/drill/sim SQL & weekly metrics", async () => {
  const { dir, dbPath } = tempDbPath("drill-sep");
  const { server, db } = createOpsServer({ dbPath });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const before = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003`)).json();
    assert.equal(before.ticket.current_verdict, "ambiguous");
    const origPhotoEv = before.bound_run.evidence_items[0];
    assert.ok(origPhotoEv.relative_path.startsWith("assets/"));
    assert.equal(origPhotoEv.evidence_origin, "ocr_cached");

    // 1. Hand-typed scenario drill on TKT-R010-003 ("主型号：EDU-753")
    const rr = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/rereview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submitted_sku_id: before.audit_case.sku_id,
        supplement_ocr_text: "主型号：EDU-753",
        face: "front",
        confidence: 0.98,
        event_key: "neg4-r010-003-drill",
      }),
    });
    assert.equal(rr.status, 200);
    const rrData = await rr.json();
    assert.equal(rrData.blocked, false);
    assert.equal(rrData.is_scenario_drill, true);
    assert.equal(rrData.formal_release_allowed, false);
    // Formal verdict MUST stay ambiguous; only simulated_preview_verdict shows pass!
    assert.equal(rrData.diff.new_verdict, "ambiguous");
    assert.equal(rrData.diff.simulated_preview_verdict, "pass");
    assert.equal(rrData.detail.ticket.current_verdict, "ambiguous");
    assert.equal(rrData.detail.bound_run.is_scenario_drill, 1);
    assert.equal(rrData.detail.bound_run.execution_mode, "scenario_drill_sim");

    // 2. Hand-typed text MUST NOT be mapped onto the old image's relative_path or bbox!
    const drillEv = rrData.detail.bound_run.evidence_items.find((e) => e.evidence_origin === "manual_scenario_drill");
    const preservedOrigEv = rrData.detail.bound_run.evidence_items.find((e) => e.evidence_origin === "ocr_cached");
    assert.ok(drillEv, "must persist manual_scenario_drill item separately");
    assert.equal(drillEv.relative_path, "");
    assert.deepEqual(drillEv.bbox, [0, 0, 0, 0]);
    assert.equal(drillEv.is_legible, 0);
    assert.equal(drillEv.binding, "UNVERIFIED");
    assert.match(drillEv.quote, /手填情景演练/);
    assert.ok(preservedOrigEv, "must preserve original untouched OCR evidence");
    assert.equal(preservedOrigEv.relative_path, origPhotoEv.relative_path);
    assert.equal(preservedOrigEv.confidence, origPhotoEv.confidence);

    // 3. Triage Skill MUST NOT claim "核对本案原件证据", must preserve drill flag & empty citations
    const triageResp = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "template", event_key: "neg4-triage-template" }),
    });
    assert.equal(triageResp.status, 200);
    const triageData = await triageResp.json();
    assert.equal(triageData.skill_result.output.is_scenario_drill, true);
    assert.equal(triageData.skill_result.output.formal_release_allowed, false);
    assert.deepEqual(triageData.skill_result.output.cited_evidence_ids, []);
    assert.equal(triageData.skill_result.output.recommended_action, "request_supplement");
    assert.ok(!triageData.skill_result.output.draft_reply.includes("核对本案原件证据"));
    assert.match(triageData.skill_result.output.draft_reply, /手填情景演练/);
    assert.match(triageData.skill_result.output.draft_reply, /非原图 OCR/);
    assert.match(triageData.skill_result.output.draft_reply, /不作正式放行/);

    // 3b. Even if an LLM attempts to cite the manual_scenario_drill item or claim original evidence, gate VETOES it!
    const vetoDrillModel = await runTicketTriageSkill(db, {
      ticketId: "TKT-R010-003",
      requestedMode: "model",
      injectedModelOutput: {
        category: "合规通过确认",
        cited_evidence_ids: [drillEv.evidence_id],
        missing_items: [],
        recommended_action: "reply_with_evidence",
        priority_suggestion: "P3_LOW",
        root_cause_hypothesis: "试图把演练文字当原图放行",
        draft_reply: "已核对本案原件证据，主型号 EDU-753 通过。",
      },
    });
    assert.equal(vetoDrillModel.status, "vetoed_to_human");
    assert.equal(vetoDrillModel.citation_check_passed, false);
    assert.equal(vetoDrillModel.output.formal_release_allowed, false);
    assert.equal(vetoDrillModel.output.is_scenario_drill, true);
    assert.ok(!vetoDrillModel.output.draft_reply.includes("核对本案原件证据"));

    // 4. Attempting override to PASS on drill ticket MUST return HTTP 400 with ZERO DB writes!
    const ovBad1 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "试图拿演练值正式放行", evidence_ids: [drillEv.evidence_id] }),
    });
    assert.equal(ovBad1.status, 400);
    const ovBad2 = await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_verdict: "pass", reason: "试图绕过演练放行", evidence_ids: [preservedOrigEv.evidence_id] }),
    });
    assert.equal(ovBad2.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ticket_overrides WHERE ticket_id = 'TKT-R010-003'").get().c, 0);
    assert.equal(db.prepare("SELECT current_verdict FROM tickets WHERE ticket_id = 'TKT-R010-003'").get().current_verdict, "ambiguous");

    // 5. Export candidate MUST preserve is_scenario_drill, formal_release_allowed=false & evidence_origin
    const cand = await (await fetch(`${base}/api/v1/ops/tickets/TKT-R010-003/export-candidate`)).json();
    assert.equal(cand.is_scenario_drill, true);
    assert.equal(cand.formal_release_allowed, false);
    assert.ok(cand.manual_scenario_warning);
    assert.equal(cand.run_trace.is_scenario_drill, true);
    assert.ok(cand.evidence_refs.some((e) => e.evidence_origin === "manual_scenario_drill" && e.relative_path === ""));

    // 6. SQL 01 coverage & /coverage API MUST keep public O2 baseline strictly at 64 units (16 ok / 48 unsupported), separate from drill!
    const analytics = await (await fetch(`${base}/api/v1/ops/analytics`)).json();
    assert.equal(analytics.data_split_summary.o2_baseline_units, 64);
    assert.equal(analytics.data_split_summary.o2_baseline_supported_ok, 16);
    assert.ok(analytics.data_split_summary.scenario_drill_runs >= 1);
    const sql01 = analytics.standalone_sql["01_coverage_by_source_rule"];
    const baselineO2Rows = sql01.rows.filter(
      (row) => row.stat_bucket === "公开基线回放" && row.source === "o2_public_dev_replay" && row.is_scenario_drill === 0,
    );
    const drillRows = sql01.rows.filter((row) => row.is_scenario_drill === 1);
    const baselineTotal = baselineO2Rows.reduce((s, r) => s + Number(r.total_units), 0);
    const baselineOk = baselineO2Rows.reduce((s, r) => s + Number(r.supported_ok_units), 0);
    const baselineR010 = baselineO2Rows.find((r) => r.rule_id === "R010");
    assert.equal(baselineTotal, 64, "O2 public baseline must stay exactly 64 units");
    assert.equal(baselineOk, 16, "O2 public baseline supported count must stay 16");
    assert.equal(baselineR010.pass_count, 1, "Baseline R010 pass_count must NOT be inflated by scenario drill");
    assert.ok(drillRows.length >= 1, "Scenario drill must appear in its own separate row");
    assert.equal(drillRows[0].stat_bucket, "手填情景演练（单列）");
    assert.equal(drillRows[0].pass_count, 0, "Scenario drill row must NOT record formal pass");

    // 7. SQL 04, SQL 05 & Weekly Report MUST strictly separate real (is_simulated=0) vs simulated (is_simulated=1) vs drill!
    const sql04 = analytics.standalone_sql["04_draft_adoption_and_latency"];
    assert.ok(sql04.rows.every((r) => r.data_nature === "真实非模拟" || r.data_nature === "受控模拟/公开练习"));
    assert.ok(sql04.rows.some((r) => r.is_simulated === 1 && r.data_nature === "受控模拟/公开练习"));
    const sql05 = analytics.standalone_sql["05_weekly_summary"];
    assert.ok(sql05.rows.some((r) => Number(r.scenario_drill_runs) >= 1 && r.data_nature === "受控模拟/公开练习"));

    const weeklyResp = await fetch(`${base}/api/v1/ops/skills/weekly-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(weeklyResp.status, 200);
    const weeklyData = await weeklyResp.json();
    assert.equal(weeklyData.output.all_numbers_verified, true);
    assert.match(weeklyData.output.markdown, /真实非模拟数据（is_simulated = 0/);
    assert.match(weeklyData.output.markdown, /公开基线回放、真实内核合成联调、受控模拟与情景演练/);
    assert.match(weeklyData.output.markdown, /手填情景演练/);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
