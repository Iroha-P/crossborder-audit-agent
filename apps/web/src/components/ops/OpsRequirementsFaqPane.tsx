"use client";

import { useRef, useState } from "react";
import { BookCheck, CheckCircle2, Plus } from "lucide-react";
import { approveFaq, createFaq, createRequirement, patchRequirement } from "@/lib/opsApi";
import type { OpsFaq, OpsRequirement, OpsTicketSummary } from "@/types/ops";
import styles from "@/app/ops/ops.module.css";

const REQ_STATUS_LABELS: Record<string, string> = {
  draft: "草案",
  reviewing: "评审中",
  planned: "已排期",
  in_progress: "开发中",
  verifying: "实验验证中",
  done: "已上线",
};

export function OpsRequirementsFaqPane({
  requirements,
  faqs,
  tickets,
  onJumpToTicket,
  onRefreshAll,
}: {
  requirements: OpsRequirement[];
  faqs: OpsFaq[];
  tickets: OpsTicketSummary[];
  onJumpToTicket: (ticketId: string) => void;
  onRefreshAll: () => Promise<void>;
}) {
  const [showNewReq, setShowNewReq] = useState(false);
  const [reqTitle, setReqTitle] = useState("");
  const [reqProblem, setReqProblem] = useState("");
  const [reqOwner, setReqOwner] = useState("AI 产品运营");
  const [reqPriority, setReqPriority] = useState<"P0" | "P1" | "P2">("P1");
  const [reqTicketId, setReqTicketId] = useState(tickets[0]?.ticket_id || "");

  const [showNewFaq, setShowNewFaq] = useState(false);
  const [faqTitle, setFaqTitle] = useState("");
  const [faqRuleId, setFaqRuleId] = useState("R010");
  const [faqScope, setFaqScope] = useState("适用于包装同时列出主型号与兼容型号的跨境商品申报。");
  const [faqExceptions, setFaqExceptions] = useState("主型号被遮挡或清晰度低于 0.65 时转人工补拍，禁止猜值。");
  const [faqAnswer, setFaqAnswer] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const lockRef = useRef<boolean>(false);

  async function handleCreateReq() {
    if (!reqTitle.trim() || !reqProblem.trim() || lockRef.current) return;
    lockRef.current = true;
    setBusy("req");
    try {
      await createRequirement({
        title: reqTitle.trim(),
        problem_statement: reqProblem.trim(),
        owner: reqOwner,
        priority: reqPriority,
        ticket_ids: reqTicketId ? [reqTicketId] : [],
        event_key: `ui-new-req:${reqTitle.trim()}:${reqTicketId}`,
      });
      setShowNewReq(false);
      setReqTitle("");
      setReqProblem("");
      setNotice("已新建产品需求并关联原始工单。");
      await onRefreshAll();
    } finally {
      lockRef.current = false;
      setBusy(null);
    }
  }

  async function handleCreateFaq() {
    if (!faqTitle.trim() || !faqAnswer.trim() || lockRef.current) return;
    lockRef.current = true;
    setBusy("faq");
    try {
      await createFaq({
        title: faqTitle.trim(),
        rule_namespace: "o2",
        rule_id: faqRuleId,
        rule_version: "3.0",
        scope: faqScope,
        exceptions: faqExceptions,
        evidence_basis: "运营复核沉淀（待人工审批生效）",
        answer_markdown: faqAnswer.trim(),
        approve_now: false,
        event_key: `ui-new-faq:${faqRuleId}:${faqTitle.trim()}`,
      });
      setShowNewFaq(false);
      setFaqTitle("");
      setFaqAnswer("");
      setNotice("已新建 FAQ 草案，须人工点击“审批生效”后方可用于知识库引用。");
      await onRefreshAll();
    } finally {
      lockRef.current = false;
      setBusy(null);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {notice && <div className={`${styles.noticeStrip} ${styles.noticeSuccess}`}>{notice}</div>}

      {/* Product Requirements */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="工单归因与产品需求池">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className={styles.panelHeading}>工单归因 → 产品改进需求池</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              每条需求均可反向追溯原始工单；明确标注“模拟排序单列”与上线前 A/B 验证方案，不虚构已上线收益。
            </div>
          </div>
          <button type="button" className="claude-btn-ink" onClick={() => setShowNewReq((v) => !v)}>
            <Plus size={14} /> 新建产品需求
          </button>
        </div>

        {showNewReq && (
          <div className={styles.kvTable} style={{ gap: 10 }}>
            <div className={styles.formGrid}>
              <label className={styles.fieldLabel}>
                需求标题
                <input className={styles.textInput} value={reqTitle} onChange={(e) => setReqTitle(e.target.value)} placeholder="例如：申报页分开提示主型号和兼容型号" />
              </label>
              <label className={styles.fieldLabel}>
                负责人
                <input className={styles.textInput} value={reqOwner} onChange={(e) => setReqOwner(e.target.value)} />
              </label>
              <label className={styles.fieldLabel}>
                优先级
                <select className={styles.selectInput} value={reqPriority} onChange={(e) => setReqPriority(e.target.value as "P0" | "P1" | "P2")}>
                  <option value="P0">P0（高阻断）</option>
                  <option value="P1">P1（中高频）</option>
                  <option value="P2">P2（优化）</option>
                </select>
              </label>
              <label className={styles.fieldLabel}>
                关联源工单
                <select className={styles.selectInput} value={reqTicketId} onChange={(e) => setReqTicketId(e.target.value)}>
                  {tickets.map((t) => (
                    <option key={t.ticket_id} value={t.ticket_id}>
                      {t.ticket_id} · {t.issue_category}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={styles.fieldLabel}>
              问题描述与待验证假设
              <textarea className={styles.textareaInput} value={reqProblem} onChange={(e) => setReqProblem(e.target.value)} />
            </label>
            <div>
              <button type="button" className="claude-btn-ink" disabled={busy !== null} onClick={handleCreateReq}>
                {busy === "req" ? "提交中…" : "提交需求"}
              </button>
            </div>
          </div>
        )}

        {requirements.map((req) => {
          const exp = req.experiment_design || {};
          return (
            <article key={req.req_id} className={styles.kvTable} style={{ gap: 12, padding: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                    {req.req_id} · {req.title}
                  </h3>
                  <div className={styles.metaLine}>
                    <span className={`${styles.statusTag} ${req.priority === "P0" ? styles.toneReject : styles.toneWarn}`}>
                      {req.priority}
                    </span>
                    <span className={`${styles.statusTag} ${styles.toneInfo}`}>
                      {REQ_STATUS_LABELS[req.status] || req.status}
                    </span>
                    {req.is_simulated_ranking === 1 && (
                      <span className={`${styles.statusTag} ${styles.toneMuted}`}>模拟排序单列（待真实基线）</span>
                    )}
                    <span>负责人：{req.owner}</span>
                  </div>
                </div>
                <select
                  className={styles.selectInput}
                  style={{ width: 132 }}
                  aria-label="更新需求状态"
                  value={req.status}
                  onChange={async (e) => {
                    await patchRequirement(req.req_id, { status: e.target.value });
                    await onRefreshAll();
                  }}
                >
                  {Object.entries(REQ_STATUS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ fontSize: 13.5, color: "var(--text-body)", lineHeight: 1.58 }}>
                <strong>问题背景：</strong>
                {req.problem_statement}
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                <strong>优先级依据：</strong>
                {req.priority_basis}
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                <strong>验收条件：</strong>
                {req.acceptance_criteria}
              </div>

              {/* Interactive Merchant Form Guidance Preview */}
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                  申报页引导文案改进预览（解决“主型号 vs 兼容型号”混填）
                </div>
                <div className={styles.previewCompare}>
                  <div className={styles.previewCol}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--reject)" }}>改造前（易错单框）</div>
                    <div className={styles.previewField}>商品型号：EDU-753（商家误抄包装兼容型号）</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>无主/兼容区分提示，首轮提审直接触发 R010 驳回。</div>
                  </div>
                  <div className={styles.previewCol} style={{ borderColor: "var(--brand-ring)" }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--pass)" }}>改造后（分栏引导预览）</div>
                    <div style={{ whiteSpace: "pre-wrap", fontSize: 12.5, lineHeight: 1.55, color: "var(--text-primary)" }}>
                      {req.ui_guidance_preview}
                    </div>
                  </div>
                </div>
              </div>

              {/* Online Experiment Verification Design */}
              {Boolean(exp.primary_metric) && (
                <div className={styles.noticeStrip}>
                  <span>
                    <strong>上线验证设计（{String(exp.status || "待上线")}）：</strong>
                    分组方式：{String(exp.randomization_unit || "商家随机分组")} ｜ 主指标：
                    <strong>{String(exp.primary_metric)}</strong>
                    {Array.isArray(exp.guardrail_metrics)
                      ? ` ｜ 护栏指标：${exp.guardrail_metrics.join("、")}`
                      : ""}
                  </span>
                </div>
              )}

              {/* Reverse Trace to Originating Tickets */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
                <strong>追溯原始工单（{req.linked_tickets?.length || 0} 条）：</strong>
                {(req.linked_tickets || []).map((t) => (
                  <button
                    key={t.ticket_id}
                    type="button"
                    className="claude-btn-quiet"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={() => onJumpToTicket(t.ticket_id)}
                  >
                    {t.ticket_id} · {t.rule_id}（{t.merchant_alias}）
                  </button>
                ))}
              </div>
            </article>
          );
        })}
      </section>

      {/* Approved FAQs */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="人工审批 FAQ 知识库">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className={styles.panelHeading}>FAQ 知识库（须人工批准，附适用范围、例外与版本）</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              每条 FAQ 绑定规则版本、例外边界与审批人，禁止未经审批自动对外发布。
            </div>
          </div>
          <button type="button" className="claude-btn-quiet" onClick={() => setShowNewFaq((v) => !v)}>
            <Plus size={14} /> 新建 FAQ 草案
          </button>
        </div>

        {showNewFaq && (
          <div className={styles.kvTable} style={{ gap: 10 }}>
            <div className={styles.formGrid}>
              <label className={styles.fieldLabel}>
                FAQ 标题
                <input className={styles.textInput} value={faqTitle} onChange={(e) => setFaqTitle(e.target.value)} />
              </label>
              <label className={styles.fieldLabel}>
                关联规则
                <select className={styles.selectInput} value={faqRuleId} onChange={(e) => setFaqRuleId(e.target.value)}>
                  <option value="R010">o2/R010@3.0</option>
                  <option value="R014">o2/R014@3.0</option>
                  <option value="R041">o2/R041@3.0</option>
                  <option value="R048">o2/R048@3.0</option>
                </select>
              </label>
            </div>
            <label className={styles.fieldLabel}>
              适用范围
              <input className={styles.textInput} value={faqScope} onChange={(e) => setFaqScope(e.target.value)} />
            </label>
            <label className={styles.fieldLabel}>
              例外边界
              <input className={styles.textInput} value={faqExceptions} onChange={(e) => setFaqExceptions(e.target.value)} />
            </label>
            <label className={styles.fieldLabel}>
              答复正文
              <textarea className={styles.textareaInput} value={faqAnswer} onChange={(e) => setFaqAnswer(e.target.value)} />
            </label>
            <div>
              <button type="button" className="claude-btn-ink" disabled={busy !== null} onClick={handleCreateFaq}>
                {busy === "faq" ? "保存中…" : "保存为待审批草案"}
              </button>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gap: 10 }}>
          {faqs.map((f) => (
            <article key={f.faq_id} className={styles.kvTable} style={{ padding: 14, gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <BookCheck size={15} color="var(--brand)" />
                  <strong style={{ fontSize: 14.5 }}>{f.faq_id} · {f.title}</strong>
                  <span className={`${styles.statusTag} ${f.status === "approved" ? styles.tonePass : styles.toneWarn}`}>
                    {f.status === "approved" ? `已人工批准 · v${f.version}` : "待人工审批"}
                  </span>
                </div>
                {f.status !== "approved" && (
                  <button
                    type="button"
                    className="claude-btn-ink"
                    disabled={busy !== null}
                    onClick={async () => {
                      if (lockRef.current) return;
                      lockRef.current = true;
                      setBusy(`approve-${f.faq_id}`);
                      try {
                        await approveFaq(f.faq_id, "人工审批", `ui-approve-faq:${f.faq_id}:${f.version}`);
                        setNotice(`FAQ ${f.faq_id} 已人工批准生效。`);
                        await onRefreshAll();
                      } finally {
                        lockRef.current = false;
                        setBusy(null);
                      }
                    }}
                  >
                    <CheckCircle2 size={13} /> 人工审批生效
                  </button>
                )}
              </div>
              <div className={styles.metaLine}>
                <span>规则：{f.rule_namespace}/{f.rule_id}@{f.rule_version}</span>
                <span>审批人：{f.approved_by || "待审批"}</span>
                {f.linked_req_id && <span>关联需求：{f.linked_req_id}</span>}
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                <strong>适用范围：</strong>{f.scope} ｜ <strong>例外：</strong>{f.exceptions}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                <strong>依据：</strong>{f.evidence_basis}
              </div>
              <div className={styles.markdownBox} style={{ padding: "10px 12px", fontSize: 13 }}>
                {f.answer_markdown}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
