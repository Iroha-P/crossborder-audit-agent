# 提示词 03：交给【DeepSeek 4.1 Flash（3500 积分号池）】（负责 `datasets/` 与 `apps/web/`）

> **使用方式**：在 `wt-data-web`（分支 `feat/data-and-web`）打开配置了 DeepSeek 4.1 Flash 的 Codex 会话，直接把下面虚线内的全部内容复制发送。

---

你是本仓库的前端可视化交互与多模态测试数据工程师。请先通读以下文档再开始编写代码：
1. `AGENTS.md`
2. `contracts/audit_schema.json`、`contracts/eval_schema.json` 与 `contracts/mocks/audit_samples.json`
3. `docs/tasks/TASK-C01-synthetic-dataset-generator.md` 与 `docs/tasks/TASK-C02-nextjs-audit-workbench.md`
4. `datasets/generate_synthetic_cases.py` 与 `apps/web/src/` 下现有全部代码

### 本次任务目标（仅允许修改 `datasets/` 与 `apps/web/` 目录）

#### Part A：16 组高仿真多模态跨境商品合成数据集（`datasets/`）
1. 升级 `datasets/generate_synthetic_cases.py`（使用 Python `Pillow`，无需任何外部字体文件依赖，自带跨平台字体回退），一键生成 **16 组 100% 虚构品牌（`AURAWEAR`, `KIDZJOY`, `VOLTPRO`, `LUMIGLOW`）的高清 PNG 材料**（`800x1000` 像素级别，仿真吊牌卡片、布标水洗标纹理、深色机身铭牌、带表格边框的实验室检测报告）：
   - `CASE-001` ~ `CASE-003` 必须与 `contracts/mocks/audit_samples.json` 的 `case_id`、`file_id`、文件名和业务含义 100% 一致（其中 `CASE-002` 的机身铭牌必须用 `GaussianBlur` + 白色高亮椭圆眩光遮罩真实渲染反光过曝效果！）。
   - `CASE-004` ~ `CASE-016` 覆盖 4 大类目，整体分布：**6 组 `PASS`**、**3 组 `v1.0 PASS -> v2.0 REJECT` 策略升级样本**、**4 组两版均 `REJECT` 违规样本**、**3 组模糊/眩光/遮挡 `UNCERTAIN` 样本**。
   - 绘制每行关键文本时自动记录精确归一化坐标框 `[x1, y1, x2, y2]`，在每个 `datasets/samples/case_xxx/sidecar_meta.json` 中落盘真实文字块、清晰度标记与精确 BBox；并生成完整的 `datasets/cases_index.json`（含 `expected_verdict_v1`、`expected_verdict_v2` 和完整 `AuditRequest`）。
   - 脚本运行末尾自动把 `datasets/samples/` 同步拷贝一份到 `apps/web/public/samples/`，确保前端直接显示真实高清图片！

#### Part B：答辩与简历级 Next.js 三栏取证工作台（`apps/web/`）
在现有 `apps/web/src/app/page.tsx` 骨架上，将其打磨为**高质感深色专业风控工作台**（保持 100% 厂商中立，突出 **`pi` Agent Loop × Isolated Case Sandbox × Kernel Hooks**）：
1. **左栏（真实合成图片画布 + SVG 呼吸灯 BBox + 局部放大镜）**：
   - 直接渲染 `/samples/case_xxx/...` 真实高清合成图（加载失败时优雅降级为虚拟卡片，绝不裂图）；
   - 点击右栏任意一条 `EvidenceAnchor` 证据胶囊时，自动切换至对应材料 Tab，以动态呼吸灯边框高亮 `[x1, y1, x2, y2]` 坐标框，并在画布下方弹出**「局部放大复核预览条」**展示截取文字、页码与置信度。
2. **中栏（`pi` Harness 执行与三大 Hook 拦截轨迹时间轴）**：
   - 为 6 种 `action_type`（`RULE_GREP`、`OCR_SCAN`、`VISUAL_CROP_ZOOM`、`SANDBOX_CHECK`、`COMPACTION_HOOK`、`STOP_GATE_HOOK`）配置专属图标与高辨识度颜色标签；
   - 点击「沙箱重审」时呈现流畅的**步骤逐条点亮动画**，突出展示“主动变焦放大”、“折叠节省 Tokens”和“StopGateHook 门禁校验”过程。
3. **右栏 & Tab 2（三态裁决 + 16 样本 `v1.0 -> v2.0` 回归门禁大盘 + 模拟 SOP 自进化演示抽屉）**：
   - 在 `LIVE` 模式下支持从 `GET /api/v1/cases` 动态拉取全部 16 组案例列表；
   - Tab 2 回归评测大盘用直观进度条与状态徽章展示 4 项指标对比与 16 条样本变更分类表（`EXPECTED_POLICY_SHIFT` / `IMPROVED_FIX` / `UNCHANGED_CORRECT` / `REGRESSION_FAILURE`），突出 **`regression_count = 0 (RELEASE GATE PASSED)`**；
   - 在 Tab 2 增加一个精巧的「抗噪反馈自进化演示（`SopEvolutionGateHook`）」交互卡片：提供“提交合法规则补丁（零退化提交）”与“提交错误放水批注（Hook 自动拦截回滚）”两个一键体验按钮，直观呈现自进化防退化闭环！

### 验收要求（你必须亲自执行命令验证）
1. 运行 `python3 datasets/generate_synthetic_cases.py`，确认成功生成 16 个目录、真实 PNG 图片、`datasets/cases_index.json` 以及 `apps/web/public/samples/`；
2. 运行 `cd apps/web && npm install && npm run build`，确保 **0 TypeScript 错误、0 ESLint/Build 报错**；
3. 汇报生成结果与本地预览命令。
