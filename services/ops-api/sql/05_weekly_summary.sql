-- 05_weekly_summary.sql
-- 按周、数据性质（真实非模拟 vs 受控模拟/公开练习）与来源汇总工单及演练情况（空周不编造趋势）
SELECT
  strftime('%Y-W%W', t.created_at) AS week_bucket,
  CASE WHEN t.is_simulated = 0 THEN '真实非模拟' ELSE '受控模拟/公开练习' END AS data_nature,
  t.is_simulated,
  t.source,
  COUNT(*) AS total_tickets,
  COUNT(DISTINCT t.group_id) AS dedup_groups,
  SUM(CASE WHEN t.status IN ('replied', 'closed') THEN 1 ELSE 0 END) AS handled_tickets,
  SUM(CASE WHEN t.status = 'awaiting_supplement' THEN 1 ELSE 0 END) AS awaiting_supplement_tickets,
  SUM(CASE WHEN t.status = 'pending_review' THEN 1 ELSE 0 END) AS pending_review_tickets,
  SUM(CASE WHEN t.draft_adopted = 1 THEN 1 ELSE 0 END) AS adopted_drafts,
  (SELECT COUNT(*) FROM audit_runs ar
   INNER JOIN tickets rt ON rt.ticket_id = ar.origin_ticket_id
   WHERE ar.is_scenario_drill = 1
     AND strftime('%Y-W%W', rt.created_at) = strftime('%Y-W%W', t.created_at)
     AND rt.source = t.source AND rt.is_simulated = t.is_simulated) AS scenario_drill_runs,
  (SELECT COUNT(*) FROM ticket_overrides ov
   INNER JOIN tickets ot ON ot.ticket_id = ov.ticket_id
   WHERE strftime('%Y-W%W', ot.created_at) = strftime('%Y-W%W', t.created_at)
     AND ot.source = t.source AND ot.is_simulated = t.is_simulated) AS human_overrides,
  CASE
    WHEN COUNT(*) = 0 THEN NULL
    ELSE ROUND(100.0 * SUM(CASE WHEN t.status IN ('replied', 'closed') THEN 1 ELSE 0 END) / COUNT(*), 2)
  END AS handled_rate_pct
FROM tickets t
GROUP BY week_bucket, data_nature, t.is_simulated, t.source
ORDER BY week_bucket DESC, t.is_simulated ASC, t.source;
