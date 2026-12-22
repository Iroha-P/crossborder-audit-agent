-- 06_sku_economics.sql
-- 附加模拟商品测算（单件贡献额 = 零售价 * (1 - 平台费率) - 采购成本 - 物流成本 - 其他费用）
-- 明确标注币种、缺值、零售价和异常费率；单件贡献额不是净利润！
SELECT
  sku_code,
  style_name,
  size,
  channel,
  currency,
  stock_qty,
  retail_price,
  purchase_cost,
  logistics_cost,
  platform_fee_rate,
  other_cost,
  CASE
    WHEN retail_price IS NULL OR retail_price <= 0 THEN NULL
    WHEN purchase_cost IS NULL OR logistics_cost IS NULL OR other_cost IS NULL THEN NULL
    WHEN platform_fee_rate IS NULL OR platform_fee_rate < 0 OR platform_fee_rate >= 1 THEN NULL
    ELSE ROUND(retail_price * (1.0 - platform_fee_rate) - purchase_cost - logistics_cost - other_cost, 2)
  END AS unit_contribution,
  CASE
    WHEN retail_price IS NULL OR retail_price <= 0 THEN '异常：零售价缺失或非正'
    WHEN platform_fee_rate IS NULL OR platform_fee_rate < 0 OR platform_fee_rate >= 1 THEN '异常：平台费率越界或缺失'
    WHEN purchase_cost IS NULL OR logistics_cost IS NULL OR other_cost IS NULL THEN '缺值：成本项不完整，未计算贡献额'
    WHEN stock_qty IS NULL OR stock_qty < 0 THEN '警告：库存缺失或异常'
    WHEN (retail_price * (1.0 - platform_fee_rate) - purchase_cost - logistics_cost - other_cost) < 0 THEN '预警：单件贡献额为负（非净利润）'
    ELSE '正常（模拟单件贡献额，非净利润）'
  END AS quality_flag,
  note
FROM sim_sku_economics
ORDER BY sku_code;
