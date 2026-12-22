"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, BookOpen, CircleAlert, ClipboardList, Cpu, RefreshCw } from "lucide-react";
import { ClaudeShell } from "@/components/claude-shell";
import { OpsAnalyticsPane } from "@/components/ops/OpsAnalyticsPane";
import { OpsKernelRunsPane } from "@/components/ops/OpsKernelRunsPane";
import { OpsRequirementsFaqPane } from "@/components/ops/OpsRequirementsFaqPane";
import { OpsTicketPane } from "@/components/ops/OpsTicketPane";
import {
  fetchOpsAnalytics,
  fetchOpsCoverage,
  fetchOpsFaqs,
  fetchOpsHealth,
  fetchOpsRequirements,
  fetchOpsRuns,
  fetchOpsTickets,
  fetchTicketDetail,
  lookupRunById,
  OPS_API_BASE,
} from "@/lib/opsApi";
import type {
  OpsAnalyticsBundle,
  OpsAuditRun,
  OpsFaq,
  OpsHealth,
  OpsRequirement,
  OpsRunLookup,
  OpsTicketDetail,
  OpsTicketSummary,
} from "@/types/ops";
import styles from "./ops.module.css";

type OpsTab = "tickets" | "requirements" | "analytics" | "kernel";

export default function OpsWorkbenchPage() {
  const [tab, setTab] = useState<OpsTab>("tickets");
  const [health, setHealth] = useState<OpsHealth | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [ticketFilters, setTicketFilters] = useState({ source: "all", rule_id: "all", status: "all", q: "" });
  const [tickets, setTickets] = useState<OpsTicketSummary[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketDetail, setTicketDetail] = useState<OpsTicketDetail | null>(null);

  const [requirements, setRequirements] = useState<OpsRequirement[]>([]);
  const [faqs, setFaqs] = useState<OpsFaq[]>([]);
  const [coverageRows, setCoverageRows] = useState<Array<Record<string, unknown>>>([]);
  const [runs, setRuns] = useState<OpsAuditRun[]>([]);

  const [scopeFilters, setScopeFilters] = useState({ source: "all", excludeSimulated: false, week: "all" });
  const [analytics, setAnalytics] = useState<OpsAnalyticsBundle | null>(null);

  const [runLookup, setRunLookup] = useState<OpsRunLookup | null>(null);
  const [runLookupError, setRunLookupError] = useState<string | null>(null);

  const loadTickets = useCallback(
    async (keepTicketId?: string) => {
      const res = await fetchOpsTickets(ticketFilters);
      setTickets(res.tickets);
      const preferred =
        keepTicketId ||
        selectedTicketId ||
        res.tickets.find((t) => t.ticket_id === "TKT-R010-001")?.ticket_id ||
        res.tickets[0]?.ticket_id ||
        null;
      const target = res.tickets.some((t) => t.ticket_id === preferred)
        ? preferred
        : res.tickets[0]?.ticket_id || null;
      setSelectedTicketId(target);
      if (target) {
        const d = await fetchTicketDetail(target);
        setTicketDetail(d);
      } else {
        setTicketDetail(null);
      }
    },
    [ticketFilters, selectedTicketId],
  );

  const refreshAll = useCallback(
    async (keepTicketId?: string) => {
      try {
        setLoadError(null);
        const [h, reqs, fq, cov, rn, an] = await Promise.all([
          fetchOpsHealth(),
          fetchOpsRequirements(),
          fetchOpsFaqs(),
          fetchOpsCoverage(),
          fetchOpsRuns(),
          fetchOpsAnalytics(scopeFilters),
        ]);
        setHealth(h);
        setRequirements(reqs.requirements);
        setFaqs(fq.faqs);
        setCoverageRows(cov.rows);
        setRuns(rn.runs);
        setAnalytics(an);
        await loadTickets(keepTicketId);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "无法连接运营服务");
      }
    },
    [scopeFilters, loadTickets],
  );

  // Sync URL query params (?ticket=..., ?tab=...) on initial load
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const qTab = sp.get("tab") as OpsTab | null;
    const qTicket = sp.get("ticket");
    if (qTab && ["tickets", "requirements", "analytics", "kernel"].includes(qTab)) {
      setTab(qTab);
    }
    void refreshAll(qTicket || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadTickets().catch((err) => setLoadError(err instanceof Error ? err.message : "加载工单失败"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketFilters]);

  useEffect(() => {
    void fetchOpsAnalytics(scopeFilters)
      .then(setAnalytics)
      .catch(() => {});
  }, [scopeFilters]);

  async function handleSelectTicket(ticketId: string) {
    setSelectedTicketId(ticketId);
    try {
      const d = await fetchTicketDetail(ticketId);
      setTicketDetail(d);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "加载工单详情失败");
    }
  }

  async function handleOpenRunLookup(runId: string) {
    setRunLookupError(null);
    try {
      const data = await lookupRunById(runId);
      setRunLookup(data);
    } catch (err) {
      setRunLookupError(err instanceof Error ? err.message : "反查失败");
    }
  }

  function handleJumpToTicket(ticketId: string) {
    setTab("tickets");
    void handleSelectTicket(ticketId);
  }

  const topbarLeft = (
    <div className="topbar-crumb">
      <strong>跨境审核运营工作台</strong>
      <span className="crumb-sep" aria-hidden="true" />
      <span>{health ? `SQLite 本地库 · ${health.counts.cases} 案 · ${health.counts.tickets} 单` : "连接本机服务中…"}</span>
      <span className="crumb-sep" aria-hidden="true" />
      <span>{health?.llm_configured ? `推理模型：${health.llm_model}` : "模板基线模式（无付费模型调用）"}</span>
    </div>
  );

  const topbarRight = (
    <>
      <div className="claude-segmented" role="tablist" aria-label="运营功能切换">
        <button type="button" role="tab" aria-pressed={tab === "tickets"} onClick={() => setTab("tickets")}>
          <ClipboardList size={13} /> 工单与证据复审
        </button>
        <button type="button" role="tab" aria-pressed={tab === "requirements"} onClick={() => setTab("requirements")}>
          <BookOpen size={13} /> 需求与 FAQ
        </button>
        <button type="button" role="tab" aria-pressed={tab === "analytics"} onClick={() => setTab("analytics")}>
          <BarChart3 size={13} /> SQL 看板与报表
        </button>
        <button type="button" role="tab" aria-pressed={tab === "kernel"} onClick={() => setTab("kernel")}>
          <Cpu size={13} /> 内核联动与运行索引
        </button>
      </div>
      <button type="button" className="claude-btn-quiet" onClick={() => void refreshAll(selectedTicketId || undefined)}>
        <RefreshCw size={13} /> 刷新
      </button>
    </>
  );

  return (
    <ClaudeShell active="ops" topbarLeft={topbarLeft} topbarRight={topbarRight}>
      <main className={styles.opsPage}>
        {loadError && (
          <div className={`${styles.noticeStrip} ${styles.noticeDanger}`} role="alert">
            <span>
              <CircleAlert size={14} style={{ display: "inline", marginRight: 6 }} />
              无法连接本地运营服务（{OPS_API_BASE}）：{loadError}。请先运行{" "}
              <code className="mono">node services/ops-api/src/server.mjs</code>，原 Agent 工作台（/）可独立使用。
            </span>
            <button type="button" className="claude-btn-quiet" onClick={() => void refreshAll()}>
              重试连接
            </button>
          </div>
        )}

        {tab === "tickets" && (
          <OpsTicketPane
            tickets={tickets}
            selectedTicketId={selectedTicketId}
            detail={ticketDetail}
            requirements={requirements}
            filters={ticketFilters}
            onFiltersChange={setTicketFilters}
            onSelectTicket={handleSelectTicket}
            onRefreshAll={refreshAll}
            onOpenRunLookup={handleOpenRunLookup}
            onJumpToReqFaq={() => setTab("requirements")}
          />
        )}

        {tab === "requirements" && (
          <OpsRequirementsFaqPane
            requirements={requirements}
            faqs={faqs}
            tickets={tickets}
            onJumpToTicket={handleJumpToTicket}
            onRefreshAll={() => refreshAll(selectedTicketId || undefined)}
          />
        )}

        {tab === "analytics" && (
          <OpsAnalyticsPane
            analytics={analytics}
            coverageRows={coverageRows}
            scopeFilters={scopeFilters}
            onScopeChange={setScopeFilters}
            onJumpToTicket={handleJumpToTicket}
          />
        )}

        {tab === "kernel" && (
          <OpsKernelRunsPane
            runs={runs}
            onOpenRunLookup={handleOpenRunLookup}
            onJumpToTicket={handleJumpToTicket}
            onRefreshAll={refreshAll}
          />
        )}

        {/* Immutable run_id reverse-lookup modal */}
        {(runLookup || runLookupError) && (
          <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label="按 run_id 反查原始运行记录">
            <div className={styles.modalDialog}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2 className={styles.panelHeading}>按 run_id 反查原始运行记录（不可变快照）</h2>
                <button
                  type="button"
                  className="claude-btn-quiet"
                  onClick={() => {
                    setRunLookup(null);
                    setRunLookupError(null);
                  }}
                >
                  关闭
                </button>
              </div>
              {runLookupError ? (
                <div className={`${styles.noticeStrip} ${styles.noticeDanger}`}>{runLookupError}</div>
              ) : (
                runLookup && (
                  <>
                    <div className={`${styles.noticeStrip} ${styles.noticeSuccess}`}>
                      {runLookup.immutable_notice}
                    </div>
                    <div className={styles.kvTable}>
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>run_id</span>
                        <span className={`${styles.kvVal} mono`}>{runLookup.run.run_id}</span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>来源 / 执行模式</span>
                        <span className={styles.kvVal}>
                          {runLookup.run.source} / {runLookup.run.execution_mode}（原标识：
                          {runLookup.run.has_original_run_id ? "真实" : "历史缺失"}）
                        </span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>原始案件 / 规则 / 提交版本</span>
                        <span className={`${styles.kvVal} mono`}>
                          {runLookup.run.raw_case_id} · {runLookup.run.rule_namespace}/{runLookup.run.rule_id}@
                          {runLookup.run.rule_version} · v{runLookup.run.submission_version}
                        </span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>原始运行结论（绝不被人工改判覆盖）</span>
                        <span className={styles.kvVal}>
                          <strong>{runLookup.run.verdict ?? "无"}</strong>（状态：{runLookup.run.execution_status}）
                        </span>
                      </div>
                      <div className={styles.kvRow}>
                        <span className={styles.kvKey}>模型 / 耗时 / 用量</span>
                        <span className={styles.kvVal}>
                          {runLookup.run.model_name ?? "无模型"} ·{" "}
                          {runLookup.run.latency_ms !== null ? `${runLookup.run.latency_ms}ms` : "未知"} · tokens:{" "}
                          {runLookup.run.prompt_tokens ?? "null"} / {runLookup.run.completion_tokens ?? "null"}
                        </span>
                      </div>
                    </div>

                    {runLookup.human_overrides.length > 0 && (
                      <div>
                        <h3 className={styles.sectionHeading} style={{ marginBottom: 6 }}>
                          独立记录的人工改判历史（{runLookup.human_overrides.length} 条）
                        </h3>
                        <div style={{ display: "grid", gap: 6 }}>
                          {runLookup.human_overrides.map((o) => (
                            <div key={o.override_id} className={styles.noticeStrip}>
                              {o.override_id}（{o.operator}）：{o.old_verdict ?? "无"} → <strong>{o.new_verdict}</strong> ｜ {o.reason}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <h3 className={styles.sectionHeading} style={{ marginBottom: 6 }}>
                        原始不可变证据与载荷快照
                      </h3>
                      <pre className={styles.codeBlock}>{JSON.stringify(runLookup.run.raw_payload, null, 2)}</pre>
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        )}
      </main>
    </ClaudeShell>
  );
}
