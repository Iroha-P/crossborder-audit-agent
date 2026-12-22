-- 03_reopen_and_supplement.sql
-- 重开工单、定向补件、跨 SKU 阻断与情景演练统计（分子/分母/零分母安全）
SELECT
  t.source,
  t.is_simulated,
  COUNT(DISTINCT t.ticket_id) AS ticket_denominator,
  SUM(CASE WHEN t.reopen_count > 0 THEN 1 ELSE 0 END) AS reopened_tickets,
  SUM(t.reopen_count) AS total_reopen_events,
  CASE
    WHEN COUNT(DISTINCT t.ticket_id) = 0 THEN NULL
    ELSE ROUND(100.0 * SUM(CASE WHEN t.reopen_count > 0 THEN 1 ELSE 0 END) / COUNT(DISTINCT t.ticket_id), 2)
  END AS reopen_rate_pct,
  (SELECT COUNT(*) FROM supplement_requests sr INNER JOIN tickets st ON st.ticket_id = sr.ticket_id
   WHERE st.source = t.source AND st.is_simulated = t.is_simulated) AS supplement_requests_total,
  (SELECT COUNT(*) FROM supplement_requests sr INNER JOIN tickets st ON st.ticket_id = sr.ticket_id
   WHERE st.source = t.source AND st.is_simulated = t.is_simulated AND sr.status = 'blocked_cross_sku') AS cross_sku_blocked_count,
  (SELECT COUNT(*) FROM supplement_requests sr INNER JOIN tickets st ON st.ticket_id = sr.ticket_id
   WHERE st.source = t.source AND st.is_simulated = t.is_simulated AND sr.status = 'rereviewed') AS rereviewed_supplements,
  (SELECT COUNT(*) FROM supplement_requests sr INNER JOIN tickets st ON st.ticket_id = sr.ticket_id
   WHERE st.source = t.source AND st.is_simulated = t.is_simulated AND sr.is_scenario_drill = 1) AS scenario_drill_supplements
FROM tickets t
GROUP BY t.source, t.is_simulated
ORDER BY t.is_simulated ASC, t.source;
