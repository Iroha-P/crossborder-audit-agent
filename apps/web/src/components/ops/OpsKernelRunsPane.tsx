"use client";

import { useEffect, useRef, useState } from "react";
import { Cpu, ExternalLink, Play, Search } from "lucide-react";
import { fetchKernelCases, runKernelAndLinkTicket } from "@/lib/opsApi";
import type { CaseEntry } from "@/types/audit";
import type { OpsAuditRun } from "@/types/ops";
import styles from "@/app/ops/ops.module.css";

export function OpsKernelRunsPane({
  runs,
  onOpenRunLookup,
  onJumpToTicket,
  onRefreshAll,
}: {
  runs: OpsAuditRun[];
  onOpenRunLookup: (runId: string) => void;
  onJumpToTicket: (ticketId: string) => void;
  onRefreshAll: (keepTicketId?: string) => Promise<void>;
}) {
  const [kernelAvailable, setKernelAvailable] = useState<boolean | null>(null);
  const [kernelError, setKernelError] = useState<string | null>(null);
  const [kernelCases, setKernelCases] = useState<CaseEntry[]>([]);
  const [caseId, setCaseId] = useState("CASE-001");
  const [ruleVersion, setRuleVersion] = useState<"v1.0" | "v2.0">("v2.0");
  const [question, setQuestion] = useState("商家咨询：吊牌和申报都写了 100% 纯棉，为什么 v2.0 下触发 B001 驳回？请核查报告第 2 页原件。");
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const [lastResult, setLastResult] = useState<{ ticket_id: string; run_id: string } | null>(null);
  const [runFilter, setRunFilter] = useState<"all" | "harness_live_kernel" | "o2_live_rule_eval" | "o2_public_dev_replay">("all");

  useEffect(() => {
    void fetchKernelCases().then((res) => {
      setKernelAvailable(res.available);
      setKernelCases(res.cases || []);
      setKernelError(res.error || null);
    });
  }, []);

  async function handleRunAndLink() {
    if (lockRef.current || busy) return;
    lockRef.current = true;
    setBusy(true);
    setKernelError(null);
    try {
      const res = await runKernelAndLinkTicket({
        case_id: caseId,
        rule_version: ruleVersion,
        merchant_question: question,
      });
      setLastResult({ ticket_id: res.ticket_id, run_id: res.run_id });
      await onRefreshAll(res.ticket_id);
    } catch (err) {
      setKernelError(err instanceof Error ? err.message : "调用真实内核失败");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  const visibleRuns = runs.filter((r) => (runFilter === "all" ? true : r.source === runFilter));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Live pi-audit-harness runner */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="调用真实 pi-audit-harness 内核并关联工单">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className={styles.panelHeading}>真实 pi-audit-harness 内核联动（最小贯通验证）</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              直接调用原 TypeScript 内核接口 <span className="mono">POST /api/v1/audit/run</span>（零内核复制，保留真实执行模式{" "}
              <span className="mono">pi_harness_live</span> 与不可篡改 <span className="mono">run_id</span>）。内置{" "}
              <span className="mono">CASE-001..016</span> 属合成材料，所建关联工单自动标记{" "}
              <span className="mono">is_simulated = 1</span>（演练工单），不会混入“仅看真实非模拟数据”报表。
            </div>
          </div>
          <a href="/" className="claude-btn-quiet">
            <ExternalLink size={13.5} /> 返回原 Agent 工作台 (/)
          </a>
        </div>

        {kernelAvailable === false && (
          <div className={`${styles.noticeStrip} ${styles.noticeWarn}`}>
            <span>
              <strong>内核连接提示：</strong>
              {kernelError || "当前未检测到运行中的 pi-audit-harness（默认 http://127.0.0.1:8000）。请按 docs/OPS_DEMO.md 启动原内核服务后再执行联动。"}
            </span>
          </div>
        )}

        <div className={styles.formGrid}>
          <label className={styles.fieldLabel}>
            选择内核支持案件
            <select className={styles.selectInput} value={caseId} onChange={(e) => setCaseId(e.target.value)}>
              {kernelCases.length > 0 ? (
                kernelCases.map((c) => (
                  <option key={c.case_id} value={c.case_id}>
                    {c.case_id} · {c.request.declaration.title}
                  </option>
                ))
              ) : (
                <>
                  <option value="CASE-001">CASE-001 · 纯棉针织开衫（B001 规则切换示例）</option>
                  <option value="CASE-004">CASE-004 · 70% 棉混纺 T 恤（容差边界）</option>
                  <option value="CASE-002">CASE-002 · 欧盟小家电 CE 认证</option>
                </>
              )}
            </select>
          </label>
          <label className={styles.fieldLabel}>
            选择规则版本
            <select
              className={styles.selectInput}
              value={ruleVersion}
              onChange={(e) => setRuleVersion(e.target.value as "v1.0" | "v2.0")}
            >
              <option value="v2.0">v2.0（纯棉零容忍 / 混纺 ±3%）</option>
              <option value="v1.0">v1.0（统一容差 ±5%）</option>
            </select>
          </label>
        </div>

        <label className={styles.fieldLabel}>
          关联工单咨询内容
          <input className={styles.textInput} value={question} onChange={(e) => setQuestion(e.target.value)} />
        </label>

        <div className={styles.actionRow}>
          <button
            type="button"
            className="claude-btn-ink"
            disabled={busy}
            onClick={handleRunAndLink}
          >
            <Play size={13.5} /> {busy ? "正在调用真实内核…" : "执行真实内核并创建关联工单"}
          </button>

          {lastResult && (
            <>
              <button
                type="button"
                className="claude-btn-quiet"
                onClick={() => onJumpToTicket(lastResult.ticket_id)}
              >
                打开关联工单 {lastResult.ticket_id}
              </button>
              <button
                type="button"
                className="claude-btn-quiet"
                onClick={() => onOpenRunLookup(lastResult.run_id)}
              >
                <Search size={13} /> 反查 run_id: {lastResult.run_id.slice(0, 22)}…
              </button>
            </>
          )}
        </div>

        {kernelError && kernelAvailable !== false && (
          <div className={`${styles.noticeStrip} ${styles.noticeDanger}`}>{kernelError}</div>
        )}
      </section>

      {/* Immutable Run Index */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="运行索引与反查">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 className={styles.panelHeading}>运行索引（audit_runs · 只追加不可篡改）</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              区分真实内核运行、O2 现场重跑与历史离线导入（标明原始 run_id 是否缺失），未知模型/用量留空不造假。
            </div>
          </div>
          <div className="claude-segmented" role="group" aria-label="筛选运行来源">
            <button type="button" aria-pressed={runFilter === "all"} onClick={() => setRunFilter("all")}>
              全部 ({runs.length})
            </button>
            <button type="button" aria-pressed={runFilter === "harness_live_kernel"} onClick={() => setRunFilter("harness_live_kernel")}>
              <Cpu size={12} /> 真实内核 ({runs.filter((r) => r.source === "harness_live_kernel").length})
            </button>
            <button type="button" aria-pressed={runFilter === "o2_live_rule_eval"} onClick={() => setRunFilter("o2_live_rule_eval")}>
              O2 现场重跑 ({runs.filter((r) => r.source === "o2_live_rule_eval").length})
            </button>
            <button type="button" aria-pressed={runFilter === "o2_public_dev_replay"} onClick={() => setRunFilter("o2_public_dev_replay")}>
              O2 离线导入 ({runs.filter((r) => r.source === "o2_public_dev_replay").length})
            </button>
          </div>
        </div>

        <div className={styles.tableWrap} style={{ maxHeight: 420, overflowY: "auto" }}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>run_id（点击反查）</th>
                <th>原运行标识</th>
                <th>来源 / 执行模式</th>
                <th>原始案件 & 版本</th>
                <th>规则</th>
                <th>状态 / 原始结论</th>
                <th>证据 / 改判</th>
                <th>模型 / 耗时</th>
                <th>关联工单</th>
              </tr>
            </thead>
            <tbody>
              {visibleRuns.map((r) => (
                <tr key={r.run_id}>
                  <td className="mono">
                    <button type="button" className={styles.linkBtn} onClick={() => onOpenRunLookup(r.run_id)}>
                      {r.run_id.length > 26 ? `${r.run_id.slice(0, 24)}…` : r.run_id}
                    </button>
                  </td>
                  <td>{r.has_original_run_id ? "真实生成" : "历史缺失"}</td>
                  <td>{r.execution_mode}</td>
                  <td className="mono">
                    {r.raw_case_id.slice(0, 14)} · v{r.submission_version}
                  </td>
                  <td className="mono">
                    {r.rule_namespace}/{r.rule_id}@{r.rule_version}
                  </td>
                  <td>
                    {r.execution_status} / <strong>{r.verdict ?? "—"}</strong>
                  </td>
                  <td>
                    {r.evidence_count ?? 0} 证据 / {r.override_count ?? 0} 改判
                  </td>
                  <td>
                    {r.model_name || "无模型"} / {r.latency_ms !== null ? `${r.latency_ms}ms` : "—"}
                  </td>
                  <td>
                    {r.linked_ticket_id ? (
                      <button type="button" className={styles.linkBtn} onClick={() => onJumpToTicket(r.linked_ticket_id!)}>
                        {r.linked_ticket_id}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
