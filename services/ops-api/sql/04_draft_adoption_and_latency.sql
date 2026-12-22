-- 04_draft_adoption_and_latency.sql
-- 草稿生成、编辑、采纳率及处理耗时（严格分离真实非模拟 is_simulated=0 与受控模拟/练习 is_simulated=1，零分母返回 NULL）
SELECT
  CASE WHEN t.is_simulated = 0 THEN '真实非模拟' ELSE '受控模拟/公开练习' END AS data_nature,
  t.is_simulated,
  t.source,
  COUNT(*) AS total_tickets,
  SUM(CASE WHEN t.draft_source IS NOT NULL AND TRIM(t.draft_reply) <> '' THEN 1 ELSE 0 END) AS drafted_tickets,
  SUM(CASE WHEN t.draft_adopted = 1 THEN 1 ELSE 0 END) AS adopted_tickets,
  SUM(CASE WHEN t.draft_edited = 1 THEN 1 ELSE 0 END) AS edited_tickets,
  CASE
    WHEN SUM(CASE WHEN t.draft_source IS NOT NULL AND TRIM(t.draft_reply) <> '' THEN 1 ELSE 0 END) = 0 THEN NULL
    ELSE ROUND(
      100.0 * SUM(CASE WHEN t.draft_adopted = 1 THEN 1 ELSE 0 END) /
      SUM(CASE WHEN t.draft_source IS NOT NULL AND TRIM(t.draft_reply) <> '' THEN 1 ELSE 0 END),
      2
    )
  END AS draft_adoption_rate_pct,
  SUM(CASE WHEN t.first_response_ms IS NULL THEN 1 ELSE 0 END) AS missing_latency_count,
  CASE
    WHEN COUNT(t.first_response_ms) = 0 THEN NULL
    ELSE ROUND(AVG(t.first_response_ms), 1)
  END AS avg_first_response_ms,
  MIN(t.first_response_ms) AS min_first_response_ms,
  MAX(t.first_response_ms) AS max_first_response_ms
FROM tickets t
GROUP BY data_nature, t.is_simulated, t.source
ORDER BY t.is_simulated ASC, t.source;
