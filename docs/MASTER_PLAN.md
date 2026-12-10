# MASTER_PLAN.md — 纯正 `pi` + 沙箱 Harness 总体架构与双线作战计划

> **战略优先级（已锁定）**：
> 1. **第一优先级（简历旗舰项目）**：打造一套**零云厂商绑定**、真正深入开源 **`pi` (`@earendil-works/pi`)** 内核思想的垂直领域多模态 Agent Harness（`packages/pi-audit-harness`），用「隔离文件沙箱 + 主动视觉变焦 Loop + 三大进程内生命周期 Hooks」彻底与过往的 `LangGraph` 项目拉开代差。
> 2. **第二优先级（顺手拿华为 ICT 赛题二奖项 · 12.15 18:00 初赛）**：通过 `adapters/huawei-agentarts/` 薄适配层（不到 60 行代码），将 `pi-audit-harness` 暴露为华为云 AgentArts Runtime 标准托管协议（`POST /invocations` + `GET /ping`），并接入华为云 MaaS（DeepSeek-V3 / Qwen2.5-VL）与控制台知识库/评估截图，代码核心丝毫不受平台污染。

---

## 一、三人团队分工矩阵（全栈 TypeScript 主干 + Python 视觉算子）

| 角色 | 负责目录 | 核心职责 | 对应的 ChatGPT 工单 |
| :--- | :--- | :--- | :--- |
| **队长（你 · 孙伟茗）**<br>Harness 内核架构 & 规则沙箱 & 赛事适配 | `contracts/`<br>`rules/`<br>`packages/pi-audit-harness/` (Hooks & 核心主控)<br>`adapters/huawei-agentarts/` | 1. 维护冻结契约与 `rules/` 法规文件树<br>2. 把控 `pi-audit-harness` 的三大核心 Hooks（`StopGate`、`Compaction`、`SopEvolutionGate`）<br>3. 用薄适配层挂载到华为云 AgentArts 并统筹 12.15 初赛收集表与录屏 | 统筹验收 + `TASK-A01`（如自己让 ChatGPT 深化 SOP 自进化子循环） |
| **队员 B**<br>`pi` 沙箱工具链 & Python 视觉算子负责人 | `packages/pi-audit-harness/src/tools/`<br>`services/vision-worker/`<br>`deploy/` | 1. 实现 Python `vision-worker`（清晰度/眩光量化、局部高分 `crop_and_enhance`、OCR 候选框 `Block #1..N` 提取）<br>2. 补完 `pi-audit-harness` 的沙箱工具执行与 `v1.0 -> v2.0` 批量回归评测器 | `TASK-B01-vision-sandbox-worker.md`<br>`TASK-B02-pi-harness-loop-and-hooks.md` |
| **队员 C**<br>可视化取证工作台 & 16 组合成样本集负责人 | `datasets/`<br>`apps/web/` | 1. 一键脚本生成 16 组带精确像素坐标框与仿真眩光/模糊退化的跨境商品材料<br>2. 打磨三栏式 Web 工作台（展示 `pi` 自主变焦切图轨迹、Hook 拦截事件与 BBox 呼吸灯高亮） | `TASK-C01-synthetic-dataset-generator.md`<br>`TASK-C02-nextjs-audit-workbench.md` |

---

## 二、双阶段推进时间表

### Stage 1：核心 `pi` Harness 闭环 + 顺手交完华为初赛（12.10 — 12.15 18:00）
- **Day 1 (12.10)**：新仓库架构冻结推送到 GitHub；队员 B 跑通 `TASK-B01` 视觉裁切与清晰度算子；队员 C 跑通 `TASK-C01` 生成 16 套多模态测试集并启动 `TASK-C02` 前端工作台。
- **Day 2 (12.11)**：队员 B 与队长合流 `TASK-B02`，让 `pi-audit-harness` 接入 OpenAI 兼容模型（可直接填华为云 MaaS API Key 调用 DeepSeek-V3 / Qwen2.5-VL），跑通 `grep_rules -> inspect_visual_region -> StopGateHook -> AuditResponse` 全链路。
- **Day 3 (12.12)**：前端切 `LIVE` 对接 `pi-audit-harness`（端口 `8000`）；跑出 16 组样本在 `v1.0` 与 `v2.0` 下的零退化回归评测报告。
- **Day 4 (12.13)**：队长用 `adapters/huawei-agentarts/` 完成华为云 AgentArts 挂载与控制台知识库/评估截图，填完 `docs/competition/submissions/` 下的初赛 Word 收集表。
- **Day 5–6 (12.14 — 12.15 中午)**：录制 4 分钟演示视频并提前上传华为官网交卷。

### Stage 2：简历深水区打磨（12.16 — 12.28 · 冲刺寒假/春招大厂 Agent 岗）
- 扩充 `rules/` 至完整 **60 条跨境法规文件树**，压测 `pi` 仅凭 `INDEX.md` + `grep_rules` 在未见法规与新版式证书上的零样本泛化率。
- 跑通完整的 **20 条带噪声人工反馈自进化实验（`SopEvolutionGateHook`）**：量化“错误放水建议拦截率”与“SOP 自动打补丁后的历史样本零退化率”，产出一份硬核消融实验表（对比：`无 Hook 单轮 VLM` vs `无变焦 Loop` vs `完整 pi Harness`）直接写上简历与个人作品集新 Case 页！
