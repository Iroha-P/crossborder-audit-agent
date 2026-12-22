-- 01_coverage_by_source_rule.sql
-- 严格分离“公开基线回放（is_scenario_drill=0）”与“情景演练（is_scenario_drill=1）”和“真实内核”，禁止演练污染公开基线覆盖率
WITH baseline_runs AS (
  SELECT r.*
  FROM audit_runs r
  INNER JOIN (
    SELECT case_key, MIN(rowid) AS base_rowid
    FROM audit_runs
    WHERE is_scenario_drill = 0 AND origin_ticket_id IS NULL
    GROUP BY case_key
  ) m ON r.case_key = m.case_key AND r.rowid = m.base_rowid
),
combined AS (
  SELECT
    '公开基线回放' AS stat_bucket,
    0 AS is_scenario_drill,
    c.source AS source,
    c.rule_namespace AS rule_namespace,
    c.rule_id AS rule_id,
    c.rule_version AS rule_version,
    COALESCE(rc.title, c.rule_id) AS rule_title,
    COUNT(*) AS total_units,
    SUM(CASE WHEN br.execution_status = 'ok' THEN 1 ELSE 0 END) AS supported_ok_units,
    SUM(CASE WHEN br.execution_status = 'unsupported' THEN 1 ELSE 0 END) AS unsupported_units,
    SUM(CASE WHEN br.execution_status = 'error' THEN 1 ELSE 0 END) AS error_units,
    SUM(CASE WHEN LOWER(COALESCE(br.verdict, '')) = 'pass' THEN 1 ELSE 0 END) AS pass_count,
    SUM(CASE WHEN LOWER(COALESCE(br.verdict, '')) = 'reject' THEN 1 ELSE 0 END) AS reject_count,
    SUM(CASE WHEN LOWER(COALESCE(br.verdict, '')) IN ('ambiguous', 'uncertain') THEN 1 ELSE 0 END) AS manual_or_ambiguous_count,
    CASE
      WHEN COUNT(*) = 0 THEN NULL
      ELSE ROUND(100.0 * SUM(CASE WHEN br.execution_status = 'ok' THEN 1 ELSE 0 END) / COUNT(*), 2)
    END AS support_rate_pct
  FROM audit_cases c
  INNER JOIN baseline_runs br ON br.case_key = c.case_key
  LEFT JOIN rules_catalog rc
    ON rc.rule_namespace = c.rule_namespace
   AND rc.rule_id = c.rule_id
   AND rc.rule_version = c.rule_version
  GROUP BY c.source, c.rule_namespace, c.rule_id, c.rule_version, rc.title

  UNION ALL

  SELECT
    CASE
      WHEN r.is_scenario_drill = 1 THEN '手填情景演练（单列）'
      WHEN r.source = 'harness_live_kernel' THEN '真实内核执行（合成样本联调）'
      ELSE 'O2 现场规则重跑'
    END AS stat_bucket,
    r.is_scenario_drill AS is_scenario_drill,
    r.source AS source,
    r.rule_namespace AS rule_namespace,
    r.rule_id AS rule_id,
    r.rule_version AS rule_version,
    COALESCE(rc.title, r.rule_id) AS rule_title,
    COUNT(*) AS total_units,
    SUM(CASE WHEN r.execution_status = 'ok' THEN 1 ELSE 0 END) AS supported_ok_units,
    SUM(CASE WHEN r.execution_status = 'unsupported' THEN 1 ELSE 0 END) AS unsupported_units,
    SUM(CASE WHEN r.execution_status = 'error' THEN 1 ELSE 0 END) AS error_units,
    SUM(CASE WHEN LOWER(COALESCE(r.verdict, '')) = 'pass' THEN 1 ELSE 0 END) AS pass_count,
    SUM(CASE WHEN LOWER(COALESCE(r.verdict, '')) = 'reject' THEN 1 ELSE 0 END) AS reject_count,
    SUM(CASE WHEN LOWER(COALESCE(r.verdict, '')) IN ('ambiguous', 'uncertain') THEN 1 ELSE 0 END) AS manual_or_ambiguous_count,
    CASE
      WHEN COUNT(*) = 0 THEN NULL
      ELSE ROUND(100.0 * SUM(CASE WHEN r.execution_status = 'ok' THEN 1 ELSE 0 END) / COUNT(*), 2)
    END AS support_rate_pct
  FROM audit_runs r
  LEFT JOIN rules_catalog rc
    ON rc.rule_namespace = r.rule_namespace
   AND rc.rule_id = r.rule_id
   AND rc.rule_version = r.rule_version
  WHERE r.origin_ticket_id IS NOT NULL OR r.is_scenario_drill = 1
  GROUP BY stat_bucket, r.is_scenario_drill, r.source, r.rule_namespace, r.rule_id, r.rule_version, rc.title
)
SELECT *
FROM combined
ORDER BY is_scenario_drill ASC, stat_bucket, source, supported_ok_units DESC, rule_id, rule_version;
