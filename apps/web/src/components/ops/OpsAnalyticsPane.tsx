"use client";

import { useState } from "react";
import { CheckCircle2, Database, Download, ExternalLink, FileSpreadsheet, Sparkles } from "lucide-react";
import { excelDownloadUrl, generateWeeklyReport } from "@/lib/opsApi";
import type { OpsAnalyticsBundle } from "@/types/ops";
import styles from "@/app/ops/ops.module.css";

export function OpsAnalyticsPane({
  analytics,
  coverageRows,
  scopeFilters,
  onScopeChange,
  onJumpToTicket,
}: {
  analytics: OpsAnalyticsBundle | null;
  coverageRows: Array<Record<string, unknown>>;
  scopeFilters: { source: string; excludeSimulated: boolean; week: string };
  onScopeChange: (next: { source: string; excludeSimulated: boolean; week: string }) => void;
  onJumpToTicket: (ticketId: string) => void;
}) {
  const [selectedMetricId, setSelectedMetricId] = useState<string>("M02_TICKETS_OPEN");
  const [coverageFilter, setCoverageFilter] = useState<"all" | "ok" | "unsupported">("all");
  const [selectedSqlId, setSelectedSqlId] = useState<string>("01_coverage_by_source_rule");
  const [showSqlDrawer, setShowSqlDrawer] = useState(false);
  const [weeklyBusy, setWeeklyBusy] = useState(false);
  const [weeklyResult, setWeeklyResult] = useState<{
    skill_run_id: string;
    execution_mode: string;
    latency_ms: number;
    output: {
      markdown: string;
      scope_label: string;
      period_label: string;
      fallback_reason: string;
      all_numbers_verified: boolean;
      metric_back_checks: Array<{
        metric_id: string;
        label: string;
        sql_value: number | null;
        denominator: number;
        verified_against_sql: boolean;
      }>;
    };
  } | null>(null);

  if (!analytics) {
    return (
      <div className={`${styles.glassPanel} ${styles.detailPanel}`}>
        正在加载 SQL 指标与统计口径…
      </div>
    );
  }

  const activeKpi =
    analytics.kpi_cards.find((k) => k.metric_id === selectedMetricId) || analytics.kpi_cards[0];

  const o2OnlyRows = coverageRows.filter((r) => r.source === "o2_public_dev_replay");
  const filteredCoverage = o2OnlyRows.filter((r) => {
    if (coverageFilter === "ok") return r.execution_status === "ok";
    if (coverageFilter === "unsupported") return r.execution_status !== "ok";
    return true;
  });

  const skuRows = analytics.standalone_sql["06_sku_economics"]?.rows || [];
  const activeSql = analytics.standalone_sql[selectedSqlId];

  async function handleGenerateWeekly() {
    setWeeklyBusy(true);
    try {
      const res = await generateWeeklyReport({
        source: scopeFilters.source,
        exclude_simulated: scopeFilters.excludeSimulated,
        week: scopeFilters.week,
        mode: "template",
      });
      setWeeklyResult(res);
    } finally {
      setWeeklyBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Scope Switcher & Export Bar */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className={styles.panelHeading}>SQL 运营看板、周报与 Excel 导出</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              当前统计口径：{analytics.period_label} ｜ 所有数字直接由 SQLite 计算，零分母显示 N/A，禁止编造趋势。
            </div>
          </div>

          <div className={styles.actionRow}>
            <a className="claude-btn-quiet" href={excelDownloadUrl()} download="egagent_ops_report.xlsx">
              <FileSpreadsheet size={14} /> 导出 Excel (.xlsx 含公式)
            </a>
            <button
              type="button"
              className="claude-btn-quiet"
              aria-expanded={showSqlDrawer}
              onClick={() => setShowSqlDrawer((v) => !v)}
            >
              <Database size={14} /> {showSqlDrawer ? "收起 SQL 源码" : "查看 6 份独立 SQL"}
            </button>
            <button
              type="button"
              className="claude-btn-ink"
              disabled={weeklyBusy}
              onClick={handleGenerateWeekly}
            >
              <Sparkles size={13.5} /> {weeklyBusy ? "生成中…" : "生成 SQL 周报 Skill"}
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <select
            className={styles.selectInput}
            style={{ width: 210 }}
            aria-label="筛选数据来源"
            value={scopeFilters.source}
            onChange={(e) => onScopeChange({ ...scopeFilters, source: e.target.value })}
          >
            <option value="all">全部来源（按列隔离）</option>
            <option value="harness_live_kernel">仅 pi-audit-harness 内核联调（合成样本）</option>
            <option value="o2_public_dev_replay">仅 O2 公开开发集回放</option>
            <option value="ops_controlled_sim">仅受控运营模拟场景</option>
          </select>

          <select
            className={styles.selectInput}
            style={{ width: 170 }}
            aria-label="筛选统计周期"
            value={scopeFilters.week}
            onChange={(e) => onScopeChange({ ...scopeFilters, week: e.target.value })}
          >
            <option value="all">全部周期</option>
            {analytics.available_weeks.map((w) => (
              <option key={w} value={w}>
                周次 {w}
              </option>
            ))}
            <option value="2026-W01">空周期验证（2026-W01）</option>
          </select>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={scopeFilters.excludeSimulated}
              onChange={(e) => onScopeChange({ ...scopeFilters, excludeSimulated: e.target.checked })}
            />
            仅看真实非模拟数据（排除 is_simulated = 1，含合成样本内核演练工单）
          </label>
        </div>

        {/* Real vs Simulated vs Scenario-Drill Separation Strip */}
        {analytics.data_split_summary && (
          <div className={styles.previewCompare}>
            <div className={styles.previewCol}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--pass)" }}>
                真实非模拟业务工单（is_simulated = 0 · 不含合成样本演练）
              </div>
              <div style={{ fontSize: 13, color: "var(--text-body)" }}>
                工单：<strong>{analytics.data_split_summary.real_non_sim.total_tickets}</strong> 单（待处理{" "}
                {analytics.data_split_summary.real_non_sim.open_tickets}）｜草稿采纳率：
                <strong>
                  {analytics.data_split_summary.real_non_sim.draft_adoption_rate_pct !== null
                    ? `${analytics.data_split_summary.real_non_sim.draft_adoption_rate_pct}%`
                    : "N/A（分母为 0）"}
                </strong>
                ｜重开率：
                <strong>
                  {analytics.data_split_summary.real_non_sim.reopen_rate_pct !== null
                    ? `${analytics.data_split_summary.real_non_sim.reopen_rate_pct}%`
                    : "N/A（分母为 0）"}
                </strong>
              </div>
            </div>
            <div className={styles.previewCol}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--uncertain)" }}>
                公开基线 / 真实内核合成联调 / 受控模拟 / 手填演练（单列隔离）
              </div>
              <div style={{ fontSize: 13, color: "var(--text-body)" }}>
                O2 基线：<strong>{analytics.data_split_summary.o2_baseline_supported_ok}/{analytics.data_split_summary.o2_baseline_units}</strong>｜内核实跑（合成样本）：
                <strong>{analytics.data_split_summary.harness_live_runs ?? 0}</strong> 次｜模拟/演练工单（is_simulated=1）：
                <strong>{analytics.data_split_summary.controlled_sim.total_tickets}</strong> 单（草稿采纳{" "}
                {analytics.data_split_summary.controlled_sim.draft_adoption_rate_pct !== null
                  ? `${analytics.data_split_summary.controlled_sim.draft_adoption_rate_pct}%`
                  : "N/A"}
                ）｜手填情景演练：<strong>{analytics.data_split_summary.scenario_drill_runs}</strong> 次（不作正式放行）
              </div>
            </div>
          </div>
        )}

        {/* 6 Clickable KPI Cards */}
        <div className={styles.kpiGrid}>
          {analytics.kpi_cards.map((card) => {
            const active = card.metric_id === activeKpi?.metric_id;
            return (
              <button
                key={card.metric_id}
                type="button"
                className={`${styles.kpiCard} ${active ? styles.kpiCardActive : ""}`}
                onClick={() => setSelectedMetricId(card.metric_id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span className={styles.kpiLabel}>{card.label}</span>
                  <span className="micro-tag mono">{card.metric_id.split("_")[0]}</span>
                </div>
                <div className={styles.kpiValue}>{card.display_value}</div>
                <div className={styles.kpiSub}>
                  分子 {card.numerator} / 分母 {card.denominator}
                  {card.missing_count > 0 ? ` / 缺失或未支持 ${card.missing_count}` : ""}
                </div>
                <div className={styles.kpiSub}>{card.note}</div>
              </button>
            );
          })}
        </div>

        {/* Drilldown Table for Selected KPI Card */}
        {activeKpi && (
          <div className={styles.subSection}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <h3 className={styles.sectionHeading}>
                指标下钻明细：{activeKpi.label}（共 {activeKpi.drilldown_rows.length} 行 · 口径：{activeKpi.period}）
              </h3>
            </div>
            {activeKpi.drilldown_rows.length === 0 ? (
              <div className={styles.noticeStrip}>
                当前筛选范围分母为 0，无明细行（绝不编造数据或虚假百分比）。
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      {Object.keys(activeKpi.drilldown_rows[0])
                        .slice(0, 8)
                        .map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeKpi.drilldown_rows.slice(0, 15).map((row, idx) => (
                      <tr key={idx}>
                        {Object.keys(activeKpi.drilldown_rows[0])
                          .slice(0, 8)
                          .map((col) => {
                            const val = row[col];
                            if (col === "ticket_id" && typeof val === "string") {
                              return (
                                <td key={col}>
                                  <button type="button" className={styles.linkBtn} onClick={() => onJumpToTicket(val)}>
                                    {val}
                                  </button>
                                </td>
                              );
                            }
                            return <td key={col}>{val === null || val === undefined ? "—" : String(val)}</td>;
                          })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Weekly Report Skill Output */}
        {weeklyResult && (
          <div className={styles.subSection}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <h3 className={styles.sectionHeading}>
                SQL 周报 Skill 输出（{weeklyResult.skill_run_id} · {weeklyResult.latency_ms}ms）
              </h3>
              <span className={`${styles.statusTag} ${weeklyResult.output.all_numbers_verified ? styles.tonePass : styles.toneReject}`}>
                <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                {weeklyResult.output.all_numbers_verified ? "全部指标已程序回查 SQL 一致" : "存在数字回查差异"}
              </span>
            </div>
            <div className={styles.noticeStrip}>
              执行模式：模板基线（{weeklyResult.output.fallback_reason}）
            </div>
            <div className={styles.markdownBox}>{weeklyResult.output.markdown}</div>
          </div>
        )}

        {/* Standalone SQL Inspector */}
        {showSqlDrawer && activeSql && (
          <div className={styles.subSection}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <h3 className={styles.sectionHeading}>可独立执行的 SQL 报告文件</h3>
              <select
                className={styles.selectInput}
                style={{ width: 290 }}
                value={selectedSqlId}
                onChange={(e) => setSelectedSqlId(e.target.value)}
              >
                {Object.values(analytics.standalone_sql).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.file} — {s.title}（{s.row_count} 行）
                  </option>
                ))}
              </select>
            </div>
            <pre className={styles.codeBlock}>{activeSql.sql}</pre>
          </div>
        )}
      </section>

      {/* O2 64-Row Coverage Reconciliation Table */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="O2 64 单元覆盖对账表">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 className={styles.panelHeading}>O2 公开开发集 64 单元逐行对账表</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              逐行登记全部 {o2OnlyRows.length} 个唯一单元；已支持四规则（16 单元）与未支持（48 单元，含桌面灯 o2/B001@3.0/3.1）严格分开，支持数不等于正确数。
            </div>
          </div>
          <div className="claude-segmented" role="group" aria-label="覆盖表筛选">
            <button type="button" aria-pressed={coverageFilter === "all"} onClick={() => setCoverageFilter("all")}>
              全部 ({o2OnlyRows.length})
            </button>
            <button type="button" aria-pressed={coverageFilter === "ok"} onClick={() => setCoverageFilter("ok")}>
              四规则已支持 ({o2OnlyRows.filter((r) => r.execution_status === "ok").length})
            </button>
            <button type="button" aria-pressed={coverageFilter === "unsupported"} onClick={() => setCoverageFilter("unsupported")}>
              未支持/只读 ({o2OnlyRows.filter((r) => r.execution_status !== "ok").length})
            </button>
          </div>
        </div>

        <div className={styles.tableWrap} style={{ maxHeight: 340, overflowY: "auto" }}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>单元 ID</th>
                <th>规则与版本</th>
                <th>规则标题</th>
                <th>执行状态</th>
                <th>离线预测结论</th>
                <th>证据行数</th>
                <th>关联工单</th>
              </tr>
            </thead>
            <tbody>
              {filteredCoverage.map((r) => (
                <tr key={String(r.case_key)}>
                  <td className="mono">{String(r.raw_case_id).slice(0, 14)}…</td>
                  <td className="mono">
                    {String(r.rule_namespace)}/{String(r.rule_id)}@{String(r.rule_version)}
                  </td>
                  <td>{String(r.rule_title)}</td>
                  <td>
                    <span className={`${styles.statusTag} ${r.execution_status === "ok" ? styles.tonePass : r.execution_status === "error" ? styles.toneReject : styles.toneMuted}`}>
                      {String(r.execution_status)}
                    </span>
                  </td>
                  <td>{r.verdict ? String(r.verdict) : "—"}</td>
                  <td>{String(r.evidence_count)}</td>
                  <td>
                    {r.primary_ticket_id ? (
                      <button type="button" className={styles.linkBtn} onClick={() => onJumpToTicket(String(r.primary_ticket_id))}>
                        {String(r.primary_ticket_id)}
                      </button>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>无工单（只读）</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Simulated SKU Unit-Economics Sheet */}
      <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="模拟商品单件贡献额测算">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 className={styles.panelHeading}>附加商品单件贡献额测算（纯模拟数据 · 与 Excel 测算页一致）</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
              公式：单件贡献额 = 零售价 × (1 - 平台费率) - 采购成本 - 物流成本 - 其他费用。明确标示币种、缺值与越界费率；单件贡献额绝非净利润。
            </div>
          </div>
          <a className="claude-btn-quiet" href={excelDownloadUrl()} download="egagent_ops_report.xlsx">
            <Download size={13.5} /> 下载同源 Excel 公式表
          </a>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>模拟货号</th>
                <th>款式与尺码</th>
                <th>渠道 / 币种</th>
                <th>库存</th>
                <th>零售价</th>
                <th>采购</th>
                <th>物流</th>
                <th>平台费率</th>
                <th>其他</th>
                <th>模拟单件贡献额</th>
                <th>校验状态</th>
              </tr>
            </thead>
            <tbody>
              {skuRows.map((s) => {
                const isAnomaly = s.unit_contribution === null || s.unit_contribution === undefined;
                const isNeg = typeof s.unit_contribution === "number" && s.unit_contribution < 0;
                return (
                  <tr key={String(s.sku_code)}>
                    <td className="mono">{String(s.sku_code)}</td>
                    <td>{String(s.style_name)} · {String(s.size)}</td>
                    <td>{String(s.channel)} ({String(s.currency)})</td>
                    <td>{s.stock_qty === null ? "缺" : String(s.stock_qty)}</td>
                    <td>{s.retail_price === null ? "缺" : String(s.retail_price)}</td>
                    <td>{s.purchase_cost === null ? "缺" : String(s.purchase_cost)}</td>
                    <td>{s.logistics_cost === null ? "缺" : String(s.logistics_cost)}</td>
                    <td>{s.platform_fee_rate === null ? "缺" : `${(Number(s.platform_fee_rate) * 100).toFixed(0)}%`}</td>
                    <td>{s.other_cost === null ? "缺" : String(s.other_cost)}</td>
                    <td>
                      <strong style={{ color: isAnomaly ? "var(--reject)" : isNeg ? "var(--uncertain)" : "var(--pass)" }}>
                        {isAnomaly ? "数据异常/缺值" : `${s.unit_contribution} ${s.currency}`}
                      </strong>
                    </td>
                    <td>
                      <span className={`${styles.statusTag} ${isAnomaly ? styles.toneReject : isNeg ? styles.toneWarn : styles.tonePass}`}>
                        {String(s.quality_flag)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Independent Amazon ESCI Summary */}
      {analytics.esci_summary?.available && (
        <section className={`${styles.glassPanel} ${styles.detailPanel}`} aria-label="Amazon ESCI 独立文本预审">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div>
              <h2 className={styles.panelHeading}>Amazon ESCI 公开文案独立预审回放（不并入工单分母）</h2>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 3 }}>
                {analytics.esci_summary.boundary_notice}
              </div>
            </div>
            <a href="/listings" className="claude-btn-quiet">
              <ExternalLink size={13.5} /> 打开原商品预审 (/listings)
            </a>
          </div>
          <div className={styles.metaLine}>
            <span>候选商品：<strong>{analytics.esci_summary.counts?.distinct_products_with_percent_bullet}</strong> 个</span>
            <span>去重卖点文本：<strong>{analytics.esci_summary.unique_percent_texts}</strong> 组</span>
            <span>数字一致：<strong>{analytics.esci_summary.results?.numeric_match}</strong></span>
            <span>比例不完整：<strong>{analytics.esci_summary.results?.no_complete_line}</strong></span>
            <span>
              比例差异线索：<strong>{analytics.esci_summary.results?.review_difference}</strong> 条（色款 4 · 品类 1 · 部位 1 · 补证 4，尚未判定违规）
            </span>
          </div>
        </section>
      )}
    </div>
  );
}
