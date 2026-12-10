# 提示词 02：交给【Codex Plus #2】（负责 `services/vision-worker/` 与 `adapters/huawei-agentarts/`）

> **使用方式**：在 `wt-vision-worker`（分支 `feat/vision-worker`）打开 Codex Plus #2，直接把下面虚线内的全部内容复制发送。

---

你是本仓库的计算机视觉算子与云端适配工程师。请先通读以下文档再开始开发：
1. `AGENTS.md`
2. `contracts/audit_schema.json` 与 `contracts/openapi.yaml`
3. `docs/tasks/TASK-B01-vision-sandbox-worker.md`
4. `services/vision-worker/app/main.py` 与 `rules/` 下全部规则文件
5. `adapters/huawei-agentarts/README.md`

### 本次任务目标（仅允许修改 `services/vision-worker/` 与 `adapters/huawei-agentarts/` 目录）

1. **完善 `services/vision-worker/`（Python 3.11 + FastAPI + Pillow + NumPy，端口 `8001`）**：
   - **`POST /api/v1/vision/scan-blocks`**：
     - 接收 `case_id` 和 `materials[]`，读取本地 `datasets/samples/<case_dir>/` 下的真实图片文件（及可选 `sidecar_meta.json`）。
     - **真实图像质量算法**：用 Pillow/NumPy 实现真实的清晰度与眩光过曝评估（计算边缘梯度/拉普拉斯方差 + 高亮饱和像素 `pixel > 245` 占比），综合输出 `clarity_score`（`0.0 ~ 1.0`）与 `is_legible`（`clarity_score >= 0.65`）。对模糊/眩光图必须实测算低分（`< 0.65`），清晰图算高分（`> 0.85`）。
     - 返回带编号的候选文本块 `Block #1..#N`（含 `page`、归一化 `bbox: [x1, y1, x2, y2]`、`quote`、`confidence`）以及结构化提取字段 `extracted_fields`。
   - **`POST /api/v1/vision/crop-region`（支撑 `pi` 主动变焦工具 `inspect_visual_region`）**：
     - 根据归一化 `bbox: [x1, y1, x2, y2]` 对原图执行 2.5 倍双三次插值裁切放大（Bicubic Upscale），在 `deglare=true` 时应用局部对比度拉伸/高光压制（AutoContrast / Gamma 校正），将处理后的切图保存到静态可访问目录（挂在 `/crops/` 下供前端放大镜展示），并重新计算 `post_crop_clarity` 返回。
   - **`POST /api/v1/vision/check-tolerance`（确定性合规算子引擎）**：
     - 严格按照 `rules/` 目录中的条款实现确定性核验：
       - `B001`：正则解析纤维成分百分比，区分 `v1.0`（统一 ±5% 宽容度）与 `v2.0`（宣称 `100%/Pure` 单一纤维掺杂任何氨纶 `Spandex/Elastane` 零容忍判 `REJECT`；多组分混纺 ±3%）；同时校验各组分百分比算术加和是否自洽。
       - `R-APP-002`：核验原产国 `Country of Origin` 与洗护说明。
       - `R-KIDS-004`：核验儿童 `CPC` 证书编号、12 个月有效期以及永久溯源批次号三方一致。
       - `R-EU-ELEC-01`：核验 `220-240V` 覆盖；当机身铭牌 `is_legible == False` 或 `clarity_score < 0.65` 时，严格输出 `UNCERTAIN`。
       - `R-COSM-005`：拦截未批准医疗功效违禁词（如 `cures eczema`, `FDA approved drug`）。
   - 同时挂载 `/samples`（指向 `../../datasets/samples`）与 `/crops` 静态路由，开启 CORS。
2. **补齐 `services/vision-worker/Dockerfile` 与完整 `pytest` 测试套件**（`tests/test_vision_worker.py`）：
   - 构造内存中的测试清晰图与人工高斯模糊/白色眩光过曝图，验证 `clarity_score` 区分度、`crop-region` 真实切图落盘，以及 `B001 v1.0` (`PASS`) vs `v2.0` (`REJECT`) 和眩光图 (`UNCERTAIN`) 全部断言通过。
3. **检查并补齐 `adapters/huawei-agentarts/`**：
   - 确保 `adapters/huawei-agentarts/Dockerfile.agentarts` 语法正确，并补充一个轻量 `smoke_test_invocations.sh` 脚本，方便 12 月 13 日一键验证 `/ping` 与 `/invocations` 符合华为云 AgentArts Runtime 协议。

### 验收要求（你必须亲自执行验证）
1. 在 `services/vision-worker` 运行 `pytest -v` 全部通过；
2. 启动 `uvicorn app.main:app --port 8001` 并用 `curl` 验证 `/health` 与核心端点返回 200 后关闭临时进程；
3. 汇报新增/修改文件列表与测试结果。
