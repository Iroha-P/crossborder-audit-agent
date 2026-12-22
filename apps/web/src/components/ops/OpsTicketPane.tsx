"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileWarning,
  GitBranch,
  History,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  createFaq,
  createRequirement,
  exportFailureCandidate,
  linkTicketsToRequirement,
  patchTicket,
  requestSupplement,
  rerunO2Rule,
  runTriage,
  submitHumanOverride,
  submitRereview,
} from "@/lib/opsApi";
import type { OpsRequirement, OpsTicketDetail, OpsTicketSummary } from "@/types/ops";
import { EvidenceImageBox } from "./EvidenceImageBox";
import styles from "@/app/ops/ops.module.css";

const STATUS_LABEL: Record<string, string> = {
  new: "新建待分诊",
  triaged: "已分诊",
  awaiting_supplement: "待商家补件",
  pending_review: "待人工复核",
  replied: "已确认答复",
  closed: "已关闭",
};

const SOURCE_LABEL: Record<string, string> = {
  o2_public_dev_replay: "公开练习·离线回放",
  o2_live_rule_eval: "O2 四规则·现场重跑",
  harness_live_kernel: "真实内核·合成演练",
  ops_controlled_sim: "受控模拟场景",
};

function verdictTone(v: string | null | undefined, status?: string): string {
  if (status === "unsupported") return styles.toneMuted;
  if (status === "error") return styles.toneReject;
  const low = (v || "").toLowerCase();
  if (low === "pass") return styles.tonePass;
  if (low === "reject") return styles.toneReject;
  if (low === "ambiguous" || low === "uncertain") return styles.toneWarn;
  return styles.toneMuted;
}

function verdictText(v: string | null | undefined, status?: string): string {
  if (status === "unsupported") return "未接入（只读）";
  if (status === "error") return "执行/结构异常";
  const low = (v || "").toLowerCase();
  if (low === "pass") return "通过 (PASS)";
  if (low === "reject") return "驳回 (REJECT)";
  if (low === "ambiguous" || low === "uncertain") return "不确定 / 转人工";
  return "无判定";
}

function shortKeyHash(str: string): string {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

export function OpsTicketPane({
  tickets,
  selectedTicketId,
  detail,
  requirements,
  filters,
  onFiltersChange,
  onSelectTicket,
  onRefreshAll,
  onOpenRunLookup,
  onJumpToReqFaq,
}: {
  tickets: OpsTicketSummary[];
  selectedTicketId: string | null;
  detail: OpsTicketDetail | null;
  requirements: OpsRequirement[];
  filters: { source: string; rule_id: string; status: string; q: string };
  onFiltersChange: (next: { source: string; rule_id: string; status: string; q: string }) => void;
  onSelectTicket: (ticketId: string) => void;
  onRefreshAll: (keepTicketId?: string) => Promise<void>;
  onOpenRunLookup: (runId: string) => void;
  onJumpToReqFaq: () => void;
}) {
  const [draftText, setDraftText] = useState("");
  const [selectedSubVersion, setSelectedSubVersion] = useState<number>(1);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "info" | "warn" | "danger" | "success"; text: string } | null>(null);

  // Synchronous in-flight mutex to prevent rapid double-clicks before React flushes disabled state
  const inflightRef = useRef<Set<string>>(new Set());

  // Supplement & re-review form
  const [showSupplementBox, setShowSupplementBox] = useState(false);
  const [supSku, setSupSku] = useState("");
  const [supOcrText, setSupOcrText] = useState("");
  const [supFace, setSupFace] = useState("back");
  const [supDeclaredModel, setSupDeclaredModel] = useState("");
  const [supNote, setSupNote] = useState("");

  // Human override form (strictly bound to current ticket's bound_run evidence)
  const [showOverrideBox, setShowOverrideBox] = useState(false);
  const [overrideVerdict, setOverrideVerdict] = useState("UNCERTAIN");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideEvidenceIds, setOverrideEvidenceIds] = useState<string[]>([]);

  // Link to Req / FAQ inline
  const [showReqBox, setShowReqBox] = useState(false);
  const [targetReqId, setTargetReqId] = useState(requirements[0]?.req_id || "NEW");
  const [newReqTitle, setNewReqTitle] = useState("");
  const [showFaqBox, setShowFaqBox] = useState(false);
  const [faqTitle, setFaqTitle] = useState("");
  const [faqScope, setFaqScope] = useState("");
  const [faqAnswer, setFaqAnswer] = useState("");

  // Candidate preview modal
  const [candidateJson, setCandidateJson] = useState<Record<string, unknown> | null>(null);

  const boundRun =
    detail?.bound_run ||
    detail?.runs.find((r) => r.run_id === detail?.ticket.run_id) ||
    null;

  useEffect(() => {
    if (!detail) return;
    setDraftText(detail.ticket.draft_reply || detail.ticket.final_reply || "");
    // Strictly bind to THIS ticket's submission_version (never another ticket's latest_submission_version!)
    setSelectedSubVersion(detail.ticket.submission_version || 1);
    const bRun = detail.bound_run || detail.runs.find((r) => r.run_id === detail.ticket.run_id) || null;
    setSelectedEvidenceId(bRun?.evidence_items?.[0]?.evidence_id ?? null);
    setOverrideEvidenceIds(
      (bRun?.evidence_items || [])
        .filter((e) => e.binding === "MATCHED" && e.is_legible === 1 && e.confidence >= 0.65)
        .map((e) => e.evidence_id),
    );
    setOverrideVerdict(detail.audit_case.rule_namespace === "o2" ? "ambiguous" : "UNCERTAIN");
    setSupSku(detail.audit_case.sku_id);
    if (detail.audit_case.rule_id === "R041") {
      setSupOcrText("标称重量：745g");
      setSupFace("back");
      setSupDeclaredModel("");
      setSupNote("【情景演练】商家补拍同款高清背面标称重量（745g，与正面 742.5g 差值 0.34% <= 1%）");
    } else if (detail.audit_case.rule_id === "R010") {
      const dm = String(detail.audit_case.declaration?.declared_model || "EDU-753");
      setSupOcrText(`主型号：${dm}`);
      setSupFace("front");
      setSupDeclaredModel(dm);
      setSupNote("【情景演练】商家高清补拍包装正面主型号区域，清晰度恢复至 0.96");
    } else if (detail.audit_case.rule_id === "R014") {
      setSupOcrText("批次号：20320229-075");
      setSupFace("front");
      setSupDeclaredModel("");
      setSupNote("【情景演练】商家重贴合法公历日期与 3 位流水号标签");
    } else {
      setSupOcrText("签发日：2029-01-01");
      setSupFace("front");
      setSupDeclaredModel("");
      setSupNote("【情景演练】商家补充清晰证明材料");
    }
    setFaqTitle(`${detail.audit_case.rule_id} · ${detail.ticket.issue_category}处理指引`);
    setFaqScope(
      `适用于规则 ${detail.audit_case.rule_namespace}/${detail.audit_case.rule_id}@${detail.audit_case.rule_version} 相关商家咨询。`,
    );
    setFaqAnswer(detail.ticket.draft_reply || detail.ticket.final_reply || "请对照规则原文与原件证据核对后修正。");
    setFeedback(null);
    setShowSupplementBox(false);
    setShowOverrideBox(false);
  }, [detail?.ticket.ticket_id, detail?.ticket.submission_version, detail?.ticket.run_id]);

  async function runGuarded(actionName: string, fn: () => Promise<void>) {
    if (inflightRef.current.has(actionName) || busyAction !== null) return;
    inflightRef.current.add(actionName);
    setBusyAction(actionName);
    try {
      await fn();
    } finally {
      inflightRef.current.delete(actionName);
      setBusyAction(null);
    }
  }

  const activeSubmission =
    detail?.submissions.find((s) => s.submission_version === selectedSubVersion) || detail?.submissions[0];
  const runsForSelectedSub = detail?.runs.filter((r) => r.submission_version === selectedSubVersion) || [];
  // When viewing the ticket's current submission_version, ALWAYS use its exact bound run_id!
  const activeRun =
    (detail && selectedSubVersion === detail.ticket.submission_version ? boundRun : null) ||
    runsForSelectedSub[runsForSelectedSub.length - 1] ||
    boundRun;

  const firstRun = detail?.runs[0];
  const hasMultiVersions = (detail?.submissions.length || 0) > 1;

  function handleTriage(mode: "auto" | "template" | "model") {
    if (!detail) return;
    void runGuarded("triage", async () => {
      setFeedback(null);
      try {
        const key = `ui-triage:${detail.ticket.ticket_id}:${detail.ticket.run_id}:${detail.skill_runs.length}:${mode}`;
        const res = await runTriage(detail.ticket.ticket_id, mode, key);
        const sr = res.skill_result as {
          execution_mode?: string;
          status?: string;
          veto_reason?: string;
          fallback_reason?: string;
          latency_ms?: number;
        };
        setDraftText(res.detail.ticket.draft_reply);
        if (sr.status === "vetoed_to_human") {
          setFeedback({ tone: "danger", text: `分诊门禁已拦截转人工：${sr.veto_reason}` });
        } else {
          setFeedback({
            tone: "success",
            text: `分诊 Skill 执行完成（${sr.execution_mode === "model_live" ? "真实模型" : "模板基线"} · ${sr.latency_ms}ms · 引文校验通过${sr.fallback_reason ? ` · ${sr.fallback_reason}` : ""}）。草稿仅保存在本地，不会外发。`,
          });
        }
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "分诊执行失败" });
      }
    });
  }

  function handleConfirmReply(closeAfter: boolean) {
    if (!detail) return;
    void runGuarded("confirm", async () => {
      try {
        const key = `ui-confirm:${detail.ticket.ticket_id}:${detail.ticket.updated_at}:${shortKeyHash(draftText)}:${closeAfter ? 1 : 0}`;
        await patchTicket(detail.ticket.ticket_id, {
          action: "confirm_reply",
          final_reply: draftText,
          close_after_reply: closeAfter,
          duration_ms: 18000,
          event_key: key,
        });
        setFeedback({
          tone: "success",
          text: closeAfter
            ? "已确认答复并关闭工单（仅内部存档，不向商家外发）。"
            : "已确认答复草稿并记录人工编辑与耗时（不外发）。",
        });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "确认答复失败" });
      }
    });
  }

  function handleSaveDraft() {
    if (!detail) return;
    void runGuarded("save_draft", async () => {
      try {
        const key = `ui-draft:${detail.ticket.ticket_id}:${detail.ticket.updated_at}:${shortKeyHash(draftText)}`;
        await patchTicket(detail.ticket.ticket_id, { draft_reply: draftText, event_key: key });
        setFeedback({ tone: "info", text: "草稿修改已保存至本地 SQLite。" });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "保存草稿失败" });
      }
    });
  }

  function handleReopen() {
    if (!detail) return;
    void runGuarded("reopen", async () => {
      try {
        const key = `ui-reopen:${detail.ticket.ticket_id}:${detail.ticket.reopen_count}:${detail.ticket.updated_at}`;
        await patchTicket(detail.ticket.ticket_id, {
          action: "reopen",
          reason: "复核重开",
          event_key: key,
        });
        setFeedback({ tone: "warn", text: "工单已重开，重开次数 +1 并已计入 SQL 重开率。" });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "重开失败" });
      }
    });
  }

  function handleRerunRule() {
    if (!detail) return;
    void runGuarded("rerun", async () => {
      try {
        const key = `ui-rerun:${detail.ticket.ticket_id}:${detail.ticket.run_id}:${detail.ticket.submission_version}:${detail.runs.length}`;
        const res = await rerunO2Rule(detail.ticket.ticket_id, key);
        setFeedback({
          tone: res.supported ? "success" : "warn",
          text: res.supported
            ? `四规则现场复跑完成（run_id: ${res.run_id}，OCR 范围：${res.ocr_cache_scope}）。`
            : `规则未接入现场执行器（返回 unsupported），已记录只读运行 ${res.run_id}，未跳转无关服装案例。`,
        });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "规则复跑失败" });
      }
    });
  }

  function handleRequestSupplement() {
    if (!detail) return;
    void runGuarded("sup_req", async () => {
      try {
        const key = `ui-sup:${detail.ticket.ticket_id}:${detail.ticket.submission_version}:${detail.supplements.length}`;
        await requestSupplement(detail.ticket.ticket_id, {
          requested_items: [supOcrText ? `请高清补拍与 ${supOcrText.split("：")[0]} 相关的同款原件` : "请补拍清晰无反光原件"],
          guidance_text: `定向补件要求：请上传同一商品（SKU：${detail.audit_case.sku_id}）的高清照片，严禁混传其他款式。`,
          is_scenario_drill: true,
          event_key: key,
        });
        setShowSupplementBox(true);
        setFeedback({
          tone: "info",
          text: "已发起定向补件请求（工单状态更新为待商家补件）。下方可提交同款补件复审或演练跨 SKU 阻断。",
        });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "发起补件失败" });
      }
    });
  }

  function handleSubmitRereview(crossSkuDrill: boolean) {
    if (!detail) return;
    void runGuarded("rereview", async () => {
      try {
        const submittedSku = crossSkuDrill ? "SKU-WRONG-OTHER-999" : supSku.trim() || detail.audit_case.sku_id;
        const key = `ui-rereview:${detail.ticket.ticket_id}:${detail.ticket.submission_version}:${detail.supplements.length}:${submittedSku}:${shortKeyHash(supOcrText)}`;
        const res = await submitRereview(detail.ticket.ticket_id, {
          submitted_sku_id: submittedSku,
          supplement_ocr_text: supOcrText,
          face: supFace,
          confidence: 0.96,
          updated_declared_model: supDeclaredModel || undefined,
          note: crossSkuDrill ? "【情景演练】提交错误 SKU（SKU-WRONG-OTHER-999）验证跨款硬阻断" : supNote,
          is_scenario_drill: true,
          event_key: key,
        });
        if (res.blocked) {
          setFeedback({ tone: "danger", text: res.block_reason || "跨 SKU 补件已被系统阻断，原结论未被覆盖。" });
        } else {
          const preview = (res.diff as { simulated_preview_verdict?: string } | undefined)?.simulated_preview_verdict;
          setFeedback({
            tone: "warn",
            text: `手填情景演练已记录（版本 v${res.detail.ticket.submission_version} · 非原图 OCR · 未绑定旧图坐标）。规则预演参考：${preview ?? "—"}；因非真实高清补拍，正式结论严格保持“不确定/待真实补拍”，不作正式放行。`,
          });
        }
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "补件复审失败" });
      }
    });
  }

  function handleOverride() {
    if (!detail) return;
    if (!overrideReason.trim()) {
      setFeedback({ tone: "warn", text: "人工改判必须填写改判理由。" });
      return;
    }
    void runGuarded("override", async () => {
      try {
        const key = `ui-override:${detail.ticket.ticket_id}:${detail.ticket.run_id}:${detail.overrides.length}:${overrideVerdict}:${shortKeyHash(overrideReason.trim())}`;
        await submitHumanOverride(detail.ticket.ticket_id, {
          new_verdict: overrideVerdict,
          reason: overrideReason.trim(),
          operator: "人工复核",
          evidence_ids: overrideEvidenceIds,
          event_key: key,
        });
        setOverrideReason("");
        setShowOverrideBox(false);
        setFeedback({
          tone: "success",
          text: `已追加人工改判记录（保留旧值并绑定 run_id: ${detail.ticket.run_id}）。原始运行记录未被修改，可点击“按 run_id 反查”验证，或直接导出脱敏失败候选。`,
        });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "改判被拒绝（未写入）" });
      }
    });
  }

  function handleExportCandidate() {
    if (!detail) return;
    void runGuarded("export_cand", async () => {
      try {
        const data = await exportFailureCandidate(detail.ticket.ticket_id);
        setCandidateJson(data);
        setFeedback({ tone: "success", text: "已生成脱敏失败案例候选 JSON（未修改任何生效规则或保护集）。" });
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "导出候选失败" });
      }
    });
  }

  function handleLinkRequirement() {
    if (!detail) return;
    void runGuarded("req", async () => {
      try {
        if (targetReqId === "NEW") {
          if (!newReqTitle.trim()) {
            setFeedback({ tone: "warn", text: "请填写新产品需求标题。" });
            return;
          }
          await createRequirement({
            title: newReqTitle.trim(),
            problem_statement: `来自工单 ${detail.ticket.ticket_id}（${detail.ticket.issue_category}）：${detail.ticket.root_cause_hypothesis || detail.ticket.merchant_question}`,
            priority: "P1",
            ticket_ids: [detail.ticket.ticket_id],
            event_key: `ui-req:${detail.ticket.ticket_id}:${shortKeyHash(newReqTitle.trim())}`,
          });
        } else {
          await linkTicketsToRequirement(targetReqId, [detail.ticket.ticket_id]);
        }
        setShowReqBox(false);
        setNewReqTitle("");
        setFeedback({ tone: "success", text: "已将当前工单关联至产品需求，可在“需求与 FAQ”页双向追溯。" });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "关联需求失败" });
      }
    });
  }

  function handleCreateFaq() {
    if (!detail) return;
    void runGuarded("faq", async () => {
      try {
        await createFaq({
          title: faqTitle,
          rule_namespace: detail.audit_case.rule_namespace,
          rule_id: detail.audit_case.rule_id,
          rule_version: detail.audit_case.rule_version,
          scope: faqScope,
          evidence_basis: `工单 ${detail.ticket.ticket_id} / 运行 ${detail.ticket.run_id}`,
          answer_markdown: faqAnswer,
          approve_now: true,
          approved_by: "人工审批",
          linked_req_id: detail.linked_requirements[0]?.req_id || null,
          event_key: `ui-faq:${detail.ticket.ticket_id}:${shortKeyHash(faqTitle + faqAnswer)}`,
        });
        setShowFaqBox(false);
        setFeedback({ tone: "success", text: "已沉淀并人工批准新 FAQ，已纳入知识库。" });
        await onRefreshAll(detail.ticket.ticket_id);
      } catch (err) {
        setFeedback({ tone: "danger", text: err instanceof Error ? err.message : "沉淀 FAQ 失败" });
      }
    });
  }

  return (
    <div className={styles.triageGrid}>
      {/* Left Queue */}
      <section className={`${styles.glassPanel} ${styles.queuePanel}`} aria-label="运营待办工单队列">
        <div className={styles.queueHeader}>
          <div className={styles.queueHeaderTop}>
            <h2 className={styles.panelHeading}>工单待办队列</h2>
            <span className="micro-tag tabular">{tickets.length} 单</span>
          </div>
          <input
            type="search"
            className={styles.searchInput}
            placeholder="搜索工单号 / 规则 / SKU / run_id…"
            value={filters.q}
            onChange={(e) => onFiltersChange({ ...filters, q: e.target.value })}
          />
          <div className={styles.filterRow}>
            <select
              className={styles.selectInput}
              aria-label="按规则筛选"
              value={filters.rule_id}
              onChange={(e) => onFiltersChange({ ...filters, rule_id: e.target.value })}
            >
              <option value="all">全部规则</option>
              <option value="R010">O2 · R010 主型号</option>
              <option value="R014">O2 · R014 批次号</option>
              <option value="R041">O2 · R041 双面重量</option>
              <option value="R048">O2 · R048 撤回日期</option>
              <option value="B001">B001（含隔离对照）</option>
            </select>
            <select
              className={styles.selectInput}
              aria-label="按状态筛选"
              value={filters.status}
              onChange={(e) => onFiltersChange({ ...filters, status: e.target.value })}
            >
              <option value="all">全部状态</option>
              <option value="new">新建待分诊</option>
              <option value="triaged">已分诊</option>
              <option value="awaiting_supplement">待补件</option>
              <option value="pending_review">待人工复核</option>
              <option value="replied">已答复</option>
              <option value="closed">已关闭</option>
            </select>
          </div>
        </div>

        <div className={styles.queueList} role="listbox" aria-label="选择工单">
          {tickets.map((t) => {
            const active = t.ticket_id === selectedTicketId;
            return (
              <button
                key={t.ticket_id}
                type="button"
                role="option"
                aria-selected={active}
                className={`${styles.queueItem} ${active ? styles.queueItemActive : ""}`}
                onClick={() => onSelectTicket(t.ticket_id)}
              >
                <div className={styles.queueItemTop}>
                  <span className={styles.queueId}>
                    {t.ticket_id} · {t.rule_namespace}/{t.rule_id}@{t.rule_version}
                  </span>
                  <span className={`${styles.statusTag} ${verdictTone(t.current_verdict, t.execution_status)}`}>
                    {verdictText(t.current_verdict, t.execution_status)}
                  </span>
                </div>
                <div className={styles.queueQuestion}>{t.merchant_question}</div>
                <div className={styles.queueMeta}>
                  <span>{SOURCE_LABEL[t.source] || t.source}</span>
                  <span>{STATUS_LABEL[t.status] || t.status}</span>
                </div>
              </button>
            );
          })}
          {tickets.length === 0 && (
            <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
              当前筛选条件下无匹配工单
            </div>
          )}
        </div>
      </section>

      {/* Right Detail Workspace */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="工单详情与证据复审">
        {!detail ? (
          <div style={{ padding: 36, textAlign: "center", color: "var(--text-muted)" }}>
            请从左侧选择一条工单开始处理。
          </div>
        ) : (
          <>
            {/* Provenance Banner */}
            <div
              className={`${styles.noticeStrip} ${
                detail.ticket.source === "harness_live_kernel" && detail.ticket.is_simulated === 0
                  ? styles.noticeSuccess
                  : detail.ticket.source === "harness_live_kernel" || boundRun?.execution_status === "unsupported"
                  ? styles.noticeWarn
                  : ""
              }`}
            >
              <span>
                <strong>来源边界：</strong>
                {detail.ticket.source === "harness_live_kernel"
                  ? detail.ticket.is_simulated === 1
                    ? `真实 pi-audit-harness 内核实时执行（execution_mode: ${boundRun?.execution_mode || "pi_harness_live"} · run_id: ${detail.ticket.run_id}，支持反查原始证据）；当前案件属合成材料、本单为演练工单（is_simulated = 1，不计入“仅看真实非模拟数据”）`
                    : `真实 pi-audit-harness 内核运行（execution_mode: ${boundRun?.execution_mode || "pi_harness_live"} · run_id: ${detail.ticket.run_id}，支持反查原始证据，非模拟工单）`
                  : `公开练习材料与受控模拟咨询（${SOURCE_LABEL[detail.ticket.source] || detail.ticket.source} · 非真实线上商家频次；${boundRun?.has_original_run_id ? "含运行标识" : "历史导入无原始 run_id"}）`}
              </span>
              <button
                type="button"
                className="claude-btn-ghost"
                onClick={() => onOpenRunLookup(detail.ticket.run_id)}
              >
                <Search size={13} /> 按 run_id 反查原始运行
              </button>
            </div>

            {/* Header */}
            <div className={styles.detailHead}>
              <div>
                <h1 className={styles.detailTitle}>
                  {detail.ticket.ticket_id} · {detail.ticket.issue_category}
                </h1>
                <div className={styles.metaLine}>
                  <span>
                    规则：<strong>{detail.audit_case.rule_namespace}/{detail.audit_case.rule_id}@{detail.audit_case.rule_version}</strong>
                    {detail.rule ? `（${detail.rule.title}）` : ""}
                  </span>
                  <span>SKU：{detail.audit_case.sku_id}</span>
                  <span>组号：{detail.ticket.group_id}</span>
                  <span>重开：{detail.ticket.reopen_count} 次</span>
                  <span className={`${styles.statusTag} ${verdictTone(detail.ticket.current_verdict, activeRun?.execution_status)}`}>
                    当前结论：{verdictText(detail.ticket.current_verdict, activeRun?.execution_status)}
                  </span>
                  <span className={`${styles.statusTag} ${styles.toneInfo}`}>
                    {STATUS_LABEL[detail.ticket.status] || detail.ticket.status}
                  </span>
                </div>
              </div>

              <div className={styles.actionRow}>
                {detail.audit_case.rule_namespace === "o2" && (
                  <button
                    type="button"
                    className="claude-btn-quiet"
                    disabled={busyAction !== null}
                    onClick={handleRerunRule}
                  >
                    <Play size={13} /> {busyAction === "rerun" ? "重跑中…" : "现场重跑规则"}
                  </button>
                )}
                <button
                  type="button"
                  className="claude-btn-ink"
                  disabled={busyAction !== null}
                  onClick={() => handleTriage("auto")}
                >
                  <Sparkles size={13.5} /> {busyAction === "triage" ? "分诊中…" : "运行分诊 Skill"}
                </button>
              </div>
            </div>

            {feedback && (
              <div
                role="status"
                className={`${styles.noticeStrip} ${
                  feedback.tone === "danger"
                    ? styles.noticeDanger
                    : feedback.tone === "warn"
                    ? styles.noticeWarn
                    : feedback.tone === "success"
                    ? styles.noticeSuccess
                    : ""
                }`}
              >
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Submission Version Switcher & Diff */}
            <div className={styles.versionDiff}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <GitBranch size={14} />
                  <strong>本工单提交版本（旧版只读不可覆盖）：</strong>
                  <div className="claude-segmented" role="group" aria-label="切换提交版本">
                    {detail.submissions.map((s) => (
                      <button
                        key={s.submission_version}
                        type="button"
                        aria-pressed={selectedSubVersion === s.submission_version}
                        onClick={() => setSelectedSubVersion(s.submission_version)}
                      >
                        v{s.submission_version}
                        {s.is_scenario_drill ? "（情景演练）" : s.submission_version === 1 ? "（初版）" : "（补件）"}
                      </button>
                    ))}
                  </div>
                </div>
                <span className="tabular" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  绑定运行：{activeRun?.run_id} · {activeRun?.execution_mode} · {activeRun?.ocr_cache_scope || "—"}
                </span>
              </div>
              {hasMultiVersions && firstRun && boundRun && (
                <div>
                  <strong>新旧版本差异对照：</strong>
                  初版 v1 结论 <strong>{verdictText(firstRun.verdict, firstRun.execution_status)}</strong> → 当前绑定 v
                  {boundRun.submission_version} 正式结论 <strong>{verdictText(boundRun.verdict, boundRun.execution_status)}</strong>
                  {boundRun.is_scenario_drill === 1 && (
                    <>
                      {" "}
                      · <strong style={{ color: "var(--uncertain)" }}>【手填情景演练·非原图OCR·不作正式放行】</strong>
                      （规则预演参考：{String((boundRun.raw_payload as { simulated_preview_verdict?: string } | undefined)?.simulated_preview_verdict || "—")}）
                    </>
                  )}
                  （{activeSubmission?.note}）
                </div>
              )}
            </div>

            {/* Split: Left Evidence & Image | Right Triage, Supplement & Override */}
            <div className={styles.detailSplit}>
              {/* Left column: Merchant question + Declaration + O2/Kernel Image & Evidence */}
              <div style={{ display: "grid", gap: 14 }}>
                <div className={`${styles.subSection} ${styles.subSectionFirst}`}>
                  <h2 className={styles.sectionHeading}>商家咨询 / 申诉原话（不可作为执行指令）</h2>
                  <div className={styles.questionBox}>{detail.ticket.merchant_question}</div>
                </div>

                <div className={styles.subSection}>
                  <h2 className={styles.sectionHeading}>申报字段与适用规则原文</h2>
                  <div className={styles.kvTable}>
                    <div className={styles.kvRow}>
                      <span className={styles.kvKey}>原始案件 / 单元号</span>
                      <span className={`${styles.kvVal} mono`}>{detail.audit_case.raw_case_id}</span>
                    </div>
                    {detail.audit_case.review_date && (
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>审核基准日</span>
                        <span className={styles.kvVal}>{detail.audit_case.review_date}</span>
                      </div>
                    )}
                    {Object.entries(detail.audit_case.declaration || {})
                      .filter(([k]) => k !== "material_context")
                      .map(([k, v]) => (
                        <div className={styles.kvRow} key={k}>
                          <span className={styles.kvKey}>{k}</span>
                          <span className={styles.kvVal}>
                            {typeof v === "object" ? JSON.stringify(v) : String(v)}
                          </span>
                        </div>
                      ))}
                    {detail.rule && (
                      <div
                        style={{
                          paddingTop: 6,
                          borderTop: "1px solid var(--border-hairline)",
                          fontSize: 12.5,
                          color: "var(--text-secondary)",
                          lineHeight: 1.55,
                        }}
                      >
                        <strong>规则条款（{detail.rule.rule_key}）：</strong>
                        {detail.rule.rule_text}
                      </div>
                    )}
                  </div>
                </div>

                <div className={styles.subSection}>
                  <h2 className={styles.sectionHeading}>原图证据定位（v{selectedSubVersion} · 点击证据行联动高亮框）</h2>
                  <EvidenceImageBox
                    submission={activeSubmission}
                    evidenceItems={activeRun?.evidence_items || []}
                    selectedEvidenceId={selectedEvidenceId}
                    onSelectEvidence={setSelectedEvidenceId}
                  />
                </div>
              </div>

              {/* Right column: Triage Draft, Supplement/Re-review, Human Override, Req/FAQ */}
              <div style={{ display: "grid", gap: 14 }}>
                <div className={`${styles.subSection} ${styles.subSectionFirst}`}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <h2 className={styles.sectionHeading}>分诊答复草稿（仅内部确认，绝不外发）</h2>
                    {detail.skill_runs[0] && (
                      <span
                        className={`${styles.statusTag} ${
                          detail.skill_runs[0].status === "ok" ? styles.toneInfo : styles.toneReject
                        }`}
                      >
                        {detail.skill_runs[0].execution_mode === "model_live"
                          ? `真实模型 ${detail.skill_runs[0].model_name}`
                          : "模板基线降级"}
                        {" · "}
                        {detail.skill_runs[0].citation_check_passed ? "引文校验通过" : "引文门禁拦截"}
                      </span>
                    )}
                  </div>

                  {detail.ticket.root_cause_hypothesis && (
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                      <strong>根因假设：</strong>
                      {detail.ticket.root_cause_hypothesis}
                    </div>
                  )}

                  <textarea
                    className={styles.textareaInput}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="点击上方“运行分诊 Skill”生成带证据引用的中文草稿，或直接人工编辑…"
                  />

                  <div className={styles.actionRow}>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      disabled={busyAction !== null}
                      onClick={handleSaveDraft}
                    >
                      {busyAction === "save_draft" ? "保存中…" : "保存编辑"}
                    </button>
                    <button
                      type="button"
                      className="claude-btn-ink"
                      disabled={busyAction !== null || !draftText.trim()}
                      onClick={() => handleConfirmReply(false)}
                    >
                      <CheckCircle2 size={13.5} /> {busyAction === "confirm" ? "提交中…" : "确认答复（不外发）"}
                    </button>
                    {(detail.ticket.status === "replied" || detail.ticket.status === "closed") && (
                      <button
                        type="button"
                        className="claude-btn-quiet"
                        disabled={busyAction !== null}
                        onClick={handleReopen}
                      >
                        <RefreshCw size={13} /> {busyAction === "reopen" ? "重开中…" : "重开工单"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Supplement & Cross-SKU Re-review */}
                <div className={styles.subSection}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <h2 className={styles.sectionHeading}>定向补件与复审（跨 SKU 硬阻断）</h2>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      onClick={() => setShowSupplementBox((v) => !v)}
                    >
                      <Upload size={13} /> {showSupplementBox ? "收起补件面板" : "展开补件 / 演练"}
                    </button>
                  </div>

                  {showSupplementBox && (
                    <div className={styles.kvTable} style={{ gap: 10 }}>
                      <div className={styles.actionRow}>
                        <button
                          type="button"
                          className="claude-btn-quiet"
                          disabled={busyAction !== null}
                          onClick={handleRequestSupplement}
                        >
                          {busyAction === "sup_req" ? "发起中…" : "1. 发起定向补件"}
                        </button>
                        <button
                          type="button"
                          className="claude-btn-ink"
                          disabled={busyAction !== null}
                          onClick={() => handleSubmitRereview(false)}
                        >
                          {busyAction === "rereview" ? "复审中…" : "2. 提交同款补件复审（情景演练）"}
                        </button>
                        <button
                          type="button"
                          className="claude-btn-quiet"
                          style={{ color: "var(--reject)" }}
                          disabled={busyAction !== null}
                          onClick={() => handleSubmitRereview(true)}
                        >
                          <ShieldAlert size={13} /> 演练跨 SKU 错图阻断
                        </button>
                      </div>
                      <div className={styles.formGrid}>
                        <label className={styles.fieldLabel}>
                          提交材料归属 SKU（当前：{detail.audit_case.sku_id}）
                          <input className={styles.textInput} value={supSku} onChange={(e) => setSupSku(e.target.value)} />
                        </label>
                        <label className={styles.fieldLabel}>
                          拍摄部位 / 面
                          <select className={styles.selectInput} value={supFace} onChange={(e) => setSupFace(e.target.value)}>
                            <option value="front">front（正面）</option>
                            <option value="back">back（背面）</option>
                          </select>
                        </label>
                      </div>
                      <label className={styles.fieldLabel}>
                        补件识别文本（情景演练用于生成新提交版本，旧版 v1 不变）
                        <input className={styles.textInput} value={supOcrText} onChange={(e) => setSupOcrText(e.target.value)} />
                      </label>
                      <label className={styles.fieldLabel}>
                        补件说明
                        <input className={styles.textInput} value={supNote} onChange={(e) => setSupNote(e.target.value)} />
                      </label>
                    </div>
                  )}

                  {detail.supplements.length > 0 && (
                    <div style={{ display: "grid", gap: 6 }}>
                      {detail.supplements.map((s) => (
                        <div
                          key={s.supplement_id}
                          className={`${styles.noticeStrip} ${s.status === "blocked_cross_sku" ? styles.noticeDanger : ""}`}
                        >
                          <span>
                            <strong>{s.supplement_id}</strong>（
                            {s.status === "blocked_cross_sku"
                              ? "跨 SKU 已阻断"
                              : s.status === "rereviewed"
                              ? `已复审 v${s.from_submission_version}→v${s.to_submission_version}`
                              : "待补件"}
                            {s.is_scenario_drill ? " · 情景演练" : ""}）：{s.block_reason || s.guidance_text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Human Override + Candidate Export + Req/FAQ */}
                <div className={styles.subSection}>
                  <h2 className={styles.sectionHeading}>人工改判、候选导出与产品沉淀</h2>
                  <div className={styles.actionRow}>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      onClick={() => setShowOverrideBox((v) => !v)}
                    >
                      <FileWarning size={13} /> 人工改判留痕
                    </button>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      disabled={busyAction !== null}
                      onClick={handleExportCandidate}
                    >
                      <Download size={13} /> 导出脱敏失败候选
                    </button>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      onClick={() => setShowReqBox((v) => !v)}
                    >
                      <AlertTriangle size={13} /> 关联/新建需求
                    </button>
                    <button
                      type="button"
                      className="claude-btn-quiet"
                      onClick={() => setShowFaqBox((v) => !v)}
                    >
                      <BookOpen size={13} /> 沉淀 FAQ
                    </button>
                  </div>

                  {showOverrideBox && (
                    <div className={styles.kvTable} style={{ gap: 8 }}>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        严格校验：仅允许勾选当前绑定运行 <span className="mono">{detail.ticket.run_id}</span> 的可读证据；证据不足/模糊时严禁改判放行（PASS）。
                      </div>
                      <div className={styles.formGrid}>
                        <label className={styles.fieldLabel}>
                          人工改判新结论（原 run_id 结论不变）
                          <select
                            className={styles.selectInput}
                            value={overrideVerdict}
                            onChange={(e) => setOverrideVerdict(e.target.value)}
                          >
                            <option value="UNCERTAIN">UNCERTAIN（转人工/待补证）</option>
                            <option value="ambiguous">ambiguous（O2 不确定）</option>
                            <option value="REJECT">REJECT（驳回）</option>
                            <option value="reject">reject（O2 驳回）</option>
                            <option value="PASS">PASS（通过 · 须证据齐全清晰）</option>
                            <option value="pass">pass（O2 通过 · 须证据齐全清晰）</option>
                          </select>
                        </label>
                        <label className={styles.fieldLabel}>
                          改判理由（必填，追加留痕）
                          <input
                            className={styles.textInput}
                            placeholder="例如：人工核对原件后转人工复审，导出失败候选"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                          />
                        </label>
                      </div>
                      {(boundRun?.evidence_items || []).length > 0 && (
                        <div style={{ display: "grid", gap: 4 }}>
                          <span style={{ fontSize: 12, color: "var(--text-secondary)", fontWeight: 500 }}>
                            选择引用当前运行证据（{boundRun?.run_id}）：
                          </span>
                          {(boundRun?.evidence_items || []).map((ev) => {
                            const checked = overrideEvidenceIds.includes(ev.evidence_id);
                            return (
                              <label
                                key={ev.evidence_id}
                                style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setOverrideEvidenceIds((prev) => Array.from(new Set([...prev, ev.evidence_id])));
                                    } else {
                                      setOverrideEvidenceIds((prev) => prev.filter((id) => id !== ev.evidence_id));
                                    }
                                  }}
                                />
                                <span className="mono">{ev.evidence_id}</span>
                                <span>{ev.quote || "（空值）"}</span>
                                <span style={{ color: "var(--text-muted)" }}>
                                  （{ev.evidence_origin === "manual_scenario_drill" ? "手填演练·不可作原图放行依据" : `置信度 ${ev.confidence.toFixed(2)} · ${ev.binding}`}）
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <div>
                        <button
                          type="button"
                          className="claude-btn-ink"
                          disabled={busyAction !== null}
                          onClick={handleOverride}
                        >
                          {busyAction === "override" ? "校验并提交中…" : "提交人工改判（不改写 audit_runs）"}
                        </button>
                      </div>
                    </div>
                  )}

                  {showReqBox && (
                    <div className={styles.kvTable} style={{ gap: 8 }}>
                      <label className={styles.fieldLabel}>
                        选择已有需求或新建需求
                        <select
                          className={styles.selectInput}
                          value={targetReqId}
                          onChange={(e) => setTargetReqId(e.target.value)}
                        >
                          {requirements.map((r) => (
                            <option key={r.req_id} value={r.req_id}>
                              {r.req_id} · {r.title}
                            </option>
                          ))}
                          <option value="NEW">+ 新建产品需求</option>
                        </select>
                      </label>
                      {targetReqId === "NEW" && (
                        <input
                          className={styles.textInput}
                          placeholder="输入需求标题，例如：申报页分开提示主型号和兼容型号"
                          value={newReqTitle}
                          onChange={(e) => setNewReqTitle(e.target.value)}
                        />
                      )}
                      <div className={styles.actionRow}>
                        <button type="button" className="claude-btn-ink" disabled={busyAction !== null} onClick={handleLinkRequirement}>
                          {busyAction === "req" ? "提交中…" : "确认关联需求"}
                        </button>
                        <button type="button" className="claude-btn-ghost" onClick={onJumpToReqFaq}>
                          前往需求与 FAQ 页查看
                        </button>
                      </div>
                    </div>
                  )}

                  {showFaqBox && (
                    <div className={styles.kvTable} style={{ gap: 8 }}>
                      <input className={styles.textInput} value={faqTitle} onChange={(e) => setFaqTitle(e.target.value)} placeholder="FAQ 标题" />
                      <input className={styles.textInput} value={faqScope} onChange={(e) => setFaqScope(e.target.value)} placeholder="适用范围" />
                      <textarea className={styles.textareaInput} value={faqAnswer} onChange={(e) => setFaqAnswer(e.target.value)} placeholder="FAQ 答复内容" />
                      <button type="button" className="claude-btn-ink" disabled={busyAction !== null} onClick={handleCreateFaq}>
                        {busyAction === "faq" ? "保存中…" : "人工审批并沉淀至 FAQ 知识库"}
                      </button>
                    </div>
                  )}

                  {detail.overrides.length > 0 && (
                    <div style={{ display: "grid", gap: 6 }}>
                      {detail.overrides.map((o) => (
                        <div key={o.override_id} className={styles.noticeStrip}>
                          <span>
                            <History size={13} style={{ display: "inline", marginRight: 5 }} />
                            <strong>{o.override_id}</strong>（{o.operator}）：{o.old_verdict || "无"} →{" "}
                            <strong>{o.new_verdict}</strong> ｜ 理由：{o.reason} ｜ 绑定{" "}
                            <button type="button" className={styles.linkBtn} onClick={() => onOpenRunLookup(o.run_id)}>
                              {o.run_id}
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {detail.linked_requirements.length > 0 && (
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                      <strong>已关联需求：</strong>
                      {detail.linked_requirements.map((r) => (
                        <button
                          key={r.req_id}
                          type="button"
                          className={styles.linkBtn}
                          style={{ marginRight: 10 }}
                          onClick={onJumpToReqFaq}
                        >
                          {r.req_id} {r.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Desensitized Candidate Export Modal */}
      {candidateJson && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label="脱敏失败案例候选导出">
          <div className={styles.modalDialog}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className={styles.panelHeading}>脱敏失败案例候选（egagent.failure_candidate.v1）</h2>
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className="claude-btn-ink"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(candidateJson, null, 2)], { type: "application/json" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `failure-candidate-${detail?.ticket.ticket_id || "case"}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download size={13} /> 下载 JSON
                </button>
                <button type="button" className="claude-btn-quiet" onClick={() => setCandidateJson(null)}>
                  关闭
                </button>
              </div>
            </div>
            <div className={styles.noticeStrip}>
              仅导出脱敏结构化候选（已移除手机号/邮箱/本机绝对路径），绝不自动修改生效规则或保护清单。
            </div>
            <pre className={styles.codeBlock}>{JSON.stringify(candidateJson, null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
