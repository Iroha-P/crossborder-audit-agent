# 跨境电商多模态商品合规审核规则手册与标准作业程序（SOP）

> **知识库切分提示（供华为云 AgentArts 企业级知识库导入）**：建议按 `## ` 二级标题进行 Markdown 语义分段切分，开启重排（Rerank）模型检索。

---

## SOP-00 · 三态结论判定准则与证据锚定总纲（全局必读）

1. **三态判定定义**：
   - **`PASS`（审核通过）**：商品申报信息（Declaration）、包装/吊牌图（`PACKAGE_IMG`）、本体缝制标/机身铭牌附签（`ATTACHED_LABEL`）、合规检测证书（`CERTIFICATE`）中规则要求的必查项全部齐全、清晰可读，且数值/批次/型号在容差范围内完全一致。
   - **`REJECT`（明确驳回）**：存在明确且清晰的违规事实或跨材料冲突（例如：申报与水洗标成分超出容差、证书已过期、缺少法定高危警示语、批次号不一致、含违禁宣称）。
   - **`UNCERTAIN`（待定 / 需人工复核或补件）**：**审慎兜底状态**。当关键核验区域出现严重反光/眩光、失焦模糊（`clarity_score < 0.65` 或 `is_legible = false`）、折叠遮挡、PDF 证书缺页或关键字段无法辨认，且其余清晰材料未见直接违规时，**严禁猜测为 `PASS` 或武断判为 `REJECT`**，必须输出 `UNCERTAIN` 并框选模糊/缺失位置，指引商家补拍。
2. **总结论（`overall_verdict`）聚合逻辑**：
   - 任一规则为 `REJECT` -> 总结论为 `REJECT`；
   - 无 `REJECT`，但存在任一规则为 `UNCERTAIN` -> 总结论为 `UNCERTAIN`；
   - 全部命中规则均为 `PASS` -> 总结论为 `PASS`。
3. **证据可回查铁律**：
   - 每一条 `RuleResult` 必须附带至少 1 个 `EvidenceAnchor`，精确记录材料 `file_id`、页码 `page`、归一化坐标框 `bbox: [x1, y1, x2, y2]` 以及核验原文摘录 `quote`。

---

## RULE-B001 (v1.0) · 纺织品纤维成分三方一致性核验（基线旧版）

- **适用范围**：`category` 为 `APPAREL` 或 `KIDS_TOYS_APPAREL`，目标站点 `US` / `EU` / `GLOBAL`。
- **严重级别**：`BLOCKER`
- **核验要求（v1.0 旧版口径）**：
  1. 比对商品申报单 `composition`、吊牌/外包装（`PACKAGE_IMG`）、缝制水洗标（`ATTACHED_LABEL`）及纤维成分检测报告（`CERTIFICATE`）。
  2. **v1.0 统一宽容度**：无论商品是否宣称 `100%` 单一纤维，所有纤维成分允许 **±5%** 的统一含量偏差（例如申报 `100% Cotton`，实测或水洗标含 `≤5%` 氨纶/其他纤维时，在 v1.0 下允许判为 `PASS`）。

---

## RULE-B001 (v2.0) · 纺织品纤维成分三方一致性核验（现行升级版 · FTC/EU 严格对齐）

- **适用范围**：`category` 为 `APPAREL` 或 `KIDS_TOYS_APPAREL`，目标站点 `US` / `EU` / `GLOBAL`。
- **严重级别**：`BLOCKER`
- **版本变更点（v1.0 -> v2.0 升级说明）**：收紧“纯天然单一纤维”与“功能性弹性纤维（氨纶 Spandex / Elastane / Lycra）”掺杂容差。
- **核验要求（v2.0 现行口径）**：
  1. **单一纯纤维零容忍条款**：凡申报单、标题或吊牌宣称 `100%`、`Pure` 或 `All` 某种单一纤维（如 `100% Cotton`、`100% Silk`），水洗标与检测报告必须为 **100% 该单一纤维**（仅装饰线除外）。若检出任何比例的氨纶（`Spandex / Elastane`）或其他混纺纤维（哪怕仅 `2%–4%`），**一律判定 `REJECT`**。
  2. **多组分混纺公差条款**：对于非 100% 单一纤维的多组分混纺服装（如申报 `70% Cotton, 30% Polyester`），各组分在申报单、水洗标与检测报告之间的误差在 **±3%** 以内判为 `PASS`，超出 ±3% 判为 `REJECT`。
  3. 若水洗标褶皱或失焦导致百分比数字无法读取，判定为 `UNCERTAIN`。

---

## RULE-R-APP-002 (v2.0) · 原产国（Country of Origin）与目标站点语言洗护标识

- **适用范围**：`category` 为 `APPAREL` 或 `KIDS_TOYS_APPAREL`。
- **严重级别**：`MAJOR`
- **核验要求**：
  1. 缝制水洗标（`ATTACHED_LABEL`）必须包含明确的英文原产国标识（如 `MADE IN CHINA`），且与申报单 `country_of_origin` 一致；缺失或冲突判 `REJECT`。
  2. 目标站点为 `US` 时，水洗标必须包含英文洗护文字或 ASTM 标准洗护图标；目标站点为 `EU` 时需具备 ISO 3758 洗护图标。

---

## RULE-R-KIDS-004 (v2.0) · 儿童商品 CPSC CPC 证书、永久溯源标与窒息警示核验

- **适用范围**：`target_audience` 为 `CHILDREN_UNDER_12` 或 `INFANT_UNDER_3` 且 `target_market` 为 `US`（或 `GLOBAL`）。
- **严重级别**：`BLOCKER`
- **核验要求**：
  1. **证书有效性**：必须具备美国消费品安全委员会要求的 `Children's Product Certificate (CPC)`，证书编号须与申报单 `cpc_cert_no` 一致，且检测签发日期距今不超过 12 个月；儿童睡衣须额外列明通过 `16 CFR Part 1615/1616`（或符合紧身睡衣黄标警示规范），含涂层/塑料件须列明 `CPSIA Lead & Phthalates` 合格。
  2. **永久溯源追踪标（Tracking Label）交叉一致**：本体永久缝制标/印字标（`ATTACHED_LABEL`）上的生产批次号（Batch/Lot No.）及生产地，必须与申报单 `tracking_label_batch` 及 CPC 证书受检批次完全一致；不一致判 `REJECT`。
  3. **塑料袋窒息/紧身阻燃警示**：若 `PACKAGE_IMG` 为透明塑料包装袋或儿童紧身睡衣包装，须清晰印有英文安全警示语。

---

## RULE-R-EU-ELEC-01 (v2.0) · 欧盟低压小家电 CE-LVD 证书、彩盒与机身铭牌三方核验

- **适用范围**：`category` 为 `SMALL_APPLIANCE`，`target_market` 为 `EU`（或 `GLOBAL`）。
- **严重级别**：`BLOCKER`
- **核验要求**：
  1. **额定电气参数一致**：申报单 `rated_voltage`、外彩盒参数栏（`PACKAGE_IMG`）、机身本体丝印/贴纸铭牌（`ATTACHED_LABEL`）及 CE-LVD 检测证书（`CERTIFICATE`）四处的额定电压范围（欧盟标准须覆盖 `220-240V~` 或宽电压 `100-240V~`）及频率（`50/60Hz`）必须一致。若仅标 `110V/120V` 美规电压销往欧盟，直接判 `REJECT`。
  2. **机身本体 CE 与 WEEE 垃圾桶标识**：机身本体铭牌（`ATTACHED_LABEL`）上必须清晰可见标准比例的 `CE` 标志与带叉轮式垃圾桶（WEEE）图标。若机身铭牌照片反光、眩光或分辨率过低无法确认本体印字，**严禁仅凭彩盒与证书放行**，必须判定为 `UNCERTAIN`。

---

## RULE-R-COSM-005 (v2.0) · 美妆个护全成分表（INCI）与医疗功效违禁词审查

- **适用范围**：`category` 为 `COSMETICS`。
- **严重级别**：`BLOCKER`
- **核验要求**：
  1. 外包装盒（`PACKAGE_IMG`）必须印有完整的国际化妆品原料命名（`Ingredients / INCI`）列表及净含量（同时标注公制 `mL/g` 与美制 `fl. oz. / oz.`，针对 `US` 站点）。
  2. 商品标题、申报卖点与外包装文案不得出现未经批准的药物治疗宣称（如 `cures eczema`、`FDA approved drug`、`eliminates skin cancer`）；一旦在任一材料检出医疗违禁宣称，直接判定 `REJECT` 并锚定违规词坐标。
