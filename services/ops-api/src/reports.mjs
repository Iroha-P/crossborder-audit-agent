import fs from "node:fs";
import path from "node:path";
import { OPS_API_ROOT, REPO_ROOT } from "./db.mjs";

const SQL_FILES = [
  { id: "01_coverage_by_source_rule", title: "按来源与规则统计覆盖", file: "01_coverage_by_source_rule.sql" },
  { id: "02_ticket_dedup_ranking", title: "去重工单组与商家排行", file: "02_ticket_dedup_ranking.sql" },
  { id: "03_reopen_and_supplement", title: "重开与定向补件统计", file: "03_reopen_and_supplement.sql" },
  { id: "04_draft_adoption_and_latency", title: "草稿采纳率与响应耗时", file: "04_draft_adoption_and_latency.sql" },
  { id: "05_weekly_summary", title: "按周运营汇总", file: "05_weekly_summary.sql" },
  { id: "06_sku_economics", title: "模拟商品单件贡献额测算", file: "06_sku_economics.sql" },
];

export function runAllStandaloneSql(db) {
  const results = {};
  for (const item of SQL_FILES) {
    const sqlPath = path.join(OPS_API_ROOT, "sql", item.file);
    const sql = fs.readFileSync(sqlPath, "utf8");
    const rows = db.prepare(sql).all();
    results[item.id] = {
      id: item.id,
      title: item.title,
      file: `services/ops-api/sql/${item.file}`,
      sql,
      row_count: rows.length,
      rows,
    };
  }
  return results;
}

export function loadEsciSummary(repoRoot = REPO_ROOT) {
  const jsonPath = path.join(repoRoot, "docs", "eval_reports", "esci-fields.json");
  if (!fs.existsSync(jsonPath)) {
    return { available: false, note: "未找到 docs/eval_reports/esci-fields.json" };
  }
  const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  return {
    available: true,
    source_id: "esci_public_text",
    ...data,
    difference_breakdown: {
      color_or_variant: 4,
      category: 1,
      garment_part: 1,
      needs_more_evidence: 4,
    },
    boundary_notice:
      "Amazon ESCI 公开文本仅用于发现字段解析与变体差异线索，无独立人工合规真值；473 个候选商品仅含 240 组不同卖点，单独统计不并入工单评测分母。",
    listings_route: "/listings",
  };
}

export function buildAnalyticsBundle(db, filters = {}) {
  const {
    source = "all",
    excludeSimulated = false,
    week = "all",
  } = filters;

  const standaloneSql = runAllStandaloneSql(db);

  // Scoped ticket filter for KPI cards & drilldown (guaranteed exact match with DB rows)
  const where = [];
  const params = [];
  if (source && source !== "all") {
    where.push("t.source = ?");
    params.push(source);
  }
  if (excludeSimulated) {
    where.push("t.is_simulated = 0");
  }
  if (week && week !== "all") {
    where.push("strftime('%Y-W%W', t.created_at) = ?");
    params.push(week);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const scopedTickets = db
    .prepare(`
      SELECT
        t.ticket_id, t.case_key, t.run_id, t.source, t.group_id, t.merchant_alias,
        t.is_simulated, t.ticket_type, t.priority, t.status, t.reopen_count,
        t.issue_category, t.current_verdict, t.draft_source, t.draft_edited,
        t.draft_adopted, t.first_response_ms, t.created_at,
        c.rule_namespace, c.rule_id, c.rule_version,
        strftime('%Y-W%W', t.created_at) AS week_bucket
      FROM tickets t
      INNER JOIN audit_cases c ON c.case_key = t.case_key
      ${whereSql}
      ORDER BY t.created_at DESC, t.ticket_id ASC
    `)
    .all(...params);

  const ticketIds = scopedTickets.map((t) => t.ticket_id);
  const ticketIdSet = new Set(ticketIds);

  // Available weeks for UI selector
  const availableWeeks = db
    .prepare("SELECT DISTINCT strftime('%Y-W%W', created_at) AS w FROM tickets ORDER BY w DESC")
    .all()
    .map((r) => r.w)
    .filter(Boolean);

  // O2 64-unit coverage check (always full 64-unit denominator from o2_public_dev_replay)
  const o2Cases = db
    .prepare(`
      SELECT c.case_key, c.raw_case_id, c.rule_id, c.rule_version, c.is_supported,
             r.execution_status, r.verdict, r.run_id
      FROM audit_cases c
      INNER JOIN audit_runs r ON r.run_id = 'o2_offline_' || c.raw_case_id
      WHERE c.source = 'o2_public_dev_replay'
    `)
    .all();

  const o2Total = o2Cases.length;
  const o2SupportedOk = o2Cases.filter((r) => r.execution_status === "ok").length;
  const o2Unsupported = o2Cases.filter((r) => r.execution_status === "unsupported").length;
  const o2Errors = o2Cases.filter((r) => r.execution_status === "error").length;

  const totalT = scopedTickets.length;
  const openTickets = scopedTickets.filter((t) =>
    ["new", "triaged", "awaiting_supplement", "pending_review"].includes(t.status),
  );
  const draftedTickets = scopedTickets.filter((t) => t.draft_source !== null);
  const adoptedTickets = draftedTickets.filter((t) => t.draft_adopted === 1);
  const reopenedTickets = scopedTickets.filter((t) => t.reopen_count > 0);
  const missingLatencyCount = scopedTickets.filter((t) => t.first_response_ms === null).length;
  const validLatencies = scopedTickets
    .map((t) => t.first_response_ms)
    .filter((v) => typeof v === "number" && Number.isFinite(v))
    .sort((a, b) => a - b);
  const medianLatencyMs =
    validLatencies.length === 0
      ? null
      : validLatencies.length % 2 === 1
      ? validLatencies[Math.floor(validLatencies.length / 2)]
      : Math.round((validLatencies[validLatencies.length / 2 - 1] + validLatencies[validLatencies.length / 2]) / 2);

  const allSupplements = db
    .prepare("SELECT * FROM supplement_requests ORDER BY created_at DESC")
    .all()
    .filter((s) => ticketIdSet.has(s.ticket_id));
  const crossSkuBlocks = allSupplements.filter((s) => s.status === "blocked_cross_sku");

  const kernelRuns = db
    .prepare(`
      SELECT run_id, case_key, raw_case_id, rule_id, rule_version, execution_mode,
             execution_status, verdict, latency_ms, created_at
      FROM audit_runs
      WHERE source = 'harness_live_kernel' AND is_scenario_drill = 0
      ORDER BY created_at DESC
    `)
    .all();

  const scenarioDrillRunsCount = db
    .prepare("SELECT COUNT(*) AS c FROM audit_runs WHERE is_scenario_drill = 1")
    .get().c;

  // Separate real non-simulated (is_simulated=0) vs controlled simulated (is_simulated=1) ticket stats
  const summarizeBucket = (rows) => {
    const open = rows.filter((t) => ["new", "triaged", "awaiting_supplement", "pending_review"].includes(t.status)).length;
    const drafted = rows.filter((t) => t.draft_source !== null).length;
    const adopted = rows.filter((t) => t.draft_source !== null && t.draft_adopted === 1).length;
    const reopened = rows.filter((t) => t.reopen_count > 0).length;
    return {
      total_tickets: rows.length,
      open_tickets: open,
      drafted_tickets: drafted,
      adopted_tickets: adopted,
      reopened_tickets: reopened,
      draft_adoption_rate_pct: drafted > 0 ? Number(((100 * adopted) / drafted).toFixed(1)) : null,
      reopen_rate_pct: rows.length > 0 ? Number(((100 * reopened) / rows.length).toFixed(1)) : null,
    };
  };
  const realBucket = summarizeBucket(scopedTickets.filter((t) => t.is_simulated === 0));
  const simBucket = summarizeBucket(scopedTickets.filter((t) => t.is_simulated === 1));

  const pct = (num, den) => (den > 0 ? Number(((100 * num) / den).toFixed(1)) : null);
  const periodLabel =
    week && week !== "all"
      ? `周次 ${week}${excludeSimulated ? " · 仅真实非模拟" : " · 含受控模拟"}`
      : `全部本地记录${source !== "all" ? ` · 来源 ${source}` : ""}${excludeSimulated ? " · 已排除模拟" : " · 含受控模拟"}`;

  const kpiCards = [
    {
      metric_id: "M01_O2_COVERAGE",
      label: "O2 四规则覆盖单元",
      value: pct(o2SupportedOk, o2Total),
      display_value: o2Total > 0 ? `${o2SupportedOk} / ${o2Total} (${pct(o2SupportedOk, o2Total)}%)` : "N/A",
      numerator: o2SupportedOk,
      denominator: o2Total,
      missing_count: o2Unsupported + o2Errors,
      period: "O2 固定公开开发集（64 单元）",
      note: `支持执行 ${o2SupportedOk} 单元，未支持 ${o2Unsupported} 单元，结构异常 ${o2Errors} 单元（支持数≠准确率）`,
      drilldown_key: "o2_coverage",
      drilldown_rows: o2Cases.slice(0, 64),
    },
    {
      metric_id: "M02_TICKETS_OPEN",
      label: "待处理工单",
      value: pct(openTickets.length, totalT),
      display_value: totalT > 0 ? `${openTickets.length} / ${totalT} (${pct(openTickets.length, totalT)}%)` : "N/A（分母为 0）",
      numerator: openTickets.length,
      denominator: totalT,
      missing_count: 0,
      period: periodLabel,
      note: `去重问题组 ${new Set(scopedTickets.map((t) => t.group_id)).size} 组，去重商家 ${new Set(scopedTickets.map((t) => t.merchant_alias)).size} 家`,
      drilldown_key: "open_tickets",
      drilldown_rows: openTickets,
    },
    {
      metric_id: "M03_DRAFT_ADOPTION",
      label: "分诊草稿采纳率",
      value: pct(adoptedTickets.length, draftedTickets.length),
      display_value:
        draftedTickets.length > 0
          ? `${pct(adoptedTickets.length, draftedTickets.length)}% (${adoptedTickets.length}/${draftedTickets.length})`
          : "N/A（无草稿分母）",
      numerator: adoptedTickets.length,
      denominator: draftedTickets.length,
      missing_count: totalT - draftedTickets.length,
      period: periodLabel,
      note: `有草稿工单 ${draftedTickets.length} 单，中位响应耗时 ${medianLatencyMs !== null ? `${Math.round(medianLatencyMs / 1000)}s` : "N/A"}（缺耗时 ${missingLatencyCount} 单）`,
      drilldown_key: "drafted_tickets",
      drilldown_rows: draftedTickets,
    },
    {
      metric_id: "M04_REOPEN_RATE",
      label: "工单重开率",
      value: pct(reopenedTickets.length, totalT),
      display_value:
        totalT > 0 ? `${pct(reopenedTickets.length, totalT)}% (${reopenedTickets.length}/${totalT})` : "N/A（分母为 0）",
      numerator: reopenedTickets.length,
      denominator: totalT,
      missing_count: 0,
      period: periodLabel,
      note: `含重开 ≥ 1 次的工单明细，零分母时不输出虚假百分比`,
      drilldown_key: "reopened_tickets",
      drilldown_rows: reopenedTickets,
    },
    {
      metric_id: "M05_CROSS_SKU_BLOCKS",
      label: "跨 SKU 补件阻断",
      value: crossSkuBlocks.length,
      display_value: `${crossSkuBlocks.length} 次（补件总计 ${allSupplements.length}）`,
      numerator: crossSkuBlocks.length,
      denominator: allSupplements.length,
      missing_count: 0,
      period: periodLabel,
      note: "补件提交时发现 SKU 冲突即硬阻断，严禁跨款定案",
      drilldown_key: "supplements",
      drilldown_rows: allSupplements,
    },
    {
      metric_id: "M06_KERNEL_RUNS",
      label: "真实内核执行（含合成样本联调）",
      value: kernelRuns.length,
      display_value: `${kernelRuns.length} 次内核实跑`,
      numerator: kernelRuns.length,
      denominator: kernelRuns.length,
      missing_count: 0,
      period: "全量真实 pi-audit-harness 执行索引（execution_mode = pi_harness_live）",
      note: "保留真实内核执行模式与不可篡改 audit_run_id；内置 CASE-001..016 属合成材料，关联工单按 is_simulated=1 归入模拟/演练口径，不混入真实非模拟业务工单",
      drilldown_key: "kernel_runs",
      drilldown_rows: kernelRuns,
    },
  ];

  // Scoped dedup ranking matching exact filter scope
  const dedupMap = new Map();
  for (const t of scopedTickets) {
    const k = `${t.is_simulated}|${t.source}|${t.rule_namespace}/${t.rule_id}|${t.issue_category}`;
    if (!dedupMap.has(k)) {
      dedupMap.set(k, {
        is_simulated: t.is_simulated,
        source: t.source,
        rule_key: `${t.rule_namespace}/${t.rule_id}`,
        issue_category: t.issue_category,
        total_tickets: 0,
        groups: new Set(),
        merchants: new Set(),
        urgent_count: 0,
        open_tickets: 0,
      });
    }
    const row = dedupMap.get(k);
    row.total_tickets++;
    row.groups.add(t.group_id);
    row.merchants.add(t.merchant_alias);
    if (t.priority === "P0_URGENT") row.urgent_count++;
    if (["new", "triaged", "awaiting_supplement", "pending_review"].includes(t.status)) row.open_tickets++;
  }
  const scopedDedupRanking = [...dedupMap.values()]
    .map((r) => ({
      is_simulated: r.is_simulated,
      source: r.source,
      rule_key: r.rule_key,
      issue_category: r.issue_category,
      total_tickets: r.total_tickets,
      dedup_issue_groups: r.groups.size,
      dedup_merchants: r.merchants.size,
      urgent_count: r.urgent_count,
      open_tickets: r.open_tickets,
    }))
    .sort((a, b) => a.is_simulated - b.is_simulated || b.dedup_issue_groups - a.dedup_issue_groups || b.total_tickets - a.total_tickets);

  return {
    filters: { source, excludeSimulated, week },
    period_label: periodLabel,
    available_weeks: availableWeeks,
    data_split_summary: {
      real_non_sim: realBucket,
      controlled_sim: simBucket,
      harness_live_runs: kernelRuns.length,
      scenario_drill_runs: scenarioDrillRunsCount,
      o2_baseline_units: o2Total,
      o2_baseline_supported_ok: o2SupportedOk,
    },
    kpi_cards: kpiCards,
    scoped_dedup_ranking: scopedDedupRanking,
    scoped_ticket_count: totalT,
    standalone_sql: standaloneSql,
    esci_summary: loadEsciSummary(),
  };
}
