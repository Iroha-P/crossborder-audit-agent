# TASK-B01: Python 视觉算子与沙箱确定性校验微服务 (`services/vision-worker/`)

- **Owner**: 队员 B
- **Target Directory**: `services/vision-worker/`（核心与任何云平台完全解耦）
- **Required Context Files**:
  1. `AGENTS.md`
  2. `contracts/audit_schema.json`
  3. `rules/SOP-00-abstention.md` & `rules/apparel/B001-fiber.md`

## 1. 任务目标
构建供 `packages/pi-audit-harness` 调用的确定性多模态视觉处理微服务（Port `8001`），提供 3 个核心算子：
1. **`POST /api/v1/vision/scan-blocks`**：输入案件材料列表，计算图像清晰度与高光过曝分数 `clarity_score`（Laplacian 方差 + 高光饱和像素占比），并输出带编号的候选文本框 `Block #1..N` 及精确归一化 `[x1, y1, x2, y2]` 坐标。
2. **`POST /api/v1/vision/crop-and-enhance`（支撑 `pi` 主动变焦循环！）**：接收 `(file_id, bbox, deglare=true)`，用 Pillow/OpenCV 对原图目标区域做 2.5x 双三次插值放大与局部对比度去眩光（CLAHE / Gamma 抑制），返回裁剪后 Base64 图与复测清晰度分数。
3. **`POST /api/v1/sandbox/check-tolerance`**：确定性混纺纤维算术求和与公差比对（区分 `B001 v1.0` ±5% 与 `v2.0` 100% 单一纤维零容忍）、日期有效期与批次号精确比对。

## 2. 验收标准
- `uvicorn app.main:app --port 8001` 启动正常，`pytest` 覆盖模糊/反光图的 `clarity_score < 0.65` 检测、`crop-and-enhance` 局部裁切输出以及 `B001 v1.0 vs v2.0` 容差断言。
