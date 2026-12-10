# TASK-C01: 16 组高仿真跨境商品多模态合规测试样本集自动生成器

- **Owner**: 队员 C
- **Target Directory**: `datasets/`
- **Required Context Files**:
  1. `AGENTS.md`
  2. `contracts/audit_schema.json`
  3. `contracts/mocks/audit_samples.json`
  4. `rules/INDEX.md` & `rules/apparel/B001-fiber.md`

## 1. 任务目标
扩展 `datasets/generate_synthetic_cases.py`，使用 `Pillow` 一键在 `datasets/samples/case_001..case_016/` 下生成 **16 组 100% 虚构品牌、带精确像素绘制坐标框 `[x1, y1, x2, y2]` 的多模态跨境商品材料**（吊牌/外彩盒图、缝制水洗标/机身铭牌图、实验室检测报告图/PDF）以及 `datasets/cases_index.json` 真值索引（含 `expected_verdict_v1` 与 `expected_verdict_v2`）：
- **6 组合规样本 (`PASS`)**（含 `CASE-003` 童装 CPC 与批次匹配）
- **3 组规则升级策略迁移样本 (`v1.0 PASS -> v2.0 REJECT`)**（含 `CASE-001` 宣称 100% 纯棉暗含 4% 氨纶）
- **4 组明确违规样本 (`REJECT`)**（电压不符、美妆违规宣称治疗湿疹、CPC 批次错位、原产国缺失）
- **3 组眩光反光 / 失焦模糊样本 (`UNCERTAIN`)**（含 `CASE-002` 用高斯模糊 + 高亮椭圆眩光遮罩模拟机身铭牌过曝，专供测试 `pi` 的主动局部裁切去眩光与 `StopGateHook` 拒识门禁）

## 2. 验收标准
- 运行 `python3 datasets/generate_synthetic_cases.py` 10 秒内生成全部 16 组样本图片与 `cases_index.json`，并自动同步静态资源至 `apps/web/public/samples/`。
