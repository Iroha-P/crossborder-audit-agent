-- 02_ticket_dedup_ranking.sql
-- 按来源与模拟标识分离，统计去重工单组（group_id）与去重商家排行（严禁将模拟排序与真实数据混排）
SELECT
  t.is_simulated,
  t.source,
  c.rule_namespace,
  c.rule_id,
  t.issue_category,
  COUNT(*) AS total_tickets,
  COUNT(DISTINCT t.group_id) AS dedup_issue_groups,
  COUNT(DISTINCT t.merchant_alias) AS dedup_merchants,
  SUM(CASE WHEN t.priority = 'P0_URGENT' THEN 1 ELSE 0 END) AS urgent_count,
  SUM(CASE WHEN t.status IN ('new', 'triaged', 'awaiting_supplement', 'pending_review') THEN 1 ELSE 0 END) AS open_tickets,
  SUM(t.reopen_count) AS total_reopens
FROM tickets t
INNER JOIN audit_cases c ON c.case_key = t.case_key
GROUP BY t.is_simulated, t.source, c.rule_namespace, c.rule_id, t.issue_category
ORDER BY t.is_simulated ASC, urgent_count DESC, dedup_issue_groups DESC, total_tickets DESC;
