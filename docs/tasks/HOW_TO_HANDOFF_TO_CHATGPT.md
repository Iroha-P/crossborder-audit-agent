# Gemini 规划 -> ChatGPT 执行：团队标准交接手册（`pi` + 沙箱 Harness 版）

本仓库核心完全面向**大厂简历级 `pi` Agent Harness 工程改造**，与外部云平台彻底解耦（华为 ICT 大赛薄适配仅存放在 `adapters/huawei-agentarts/`）。

---

## 1. 原子工单分配表

| 工单文件 | 执行人 | 负责目录 | 分支建议 | 核心产出 |
| :--- | :--- | :--- | :--- | :--- |
| `TASK-B01-vision-sandbox-worker.md` | **队员 B** | `services/vision-worker/` | `feat/vision-worker` | Python 图像清晰度/眩光检测、2.5x 局部高分裁切去眩光、OCR 候选框提取 |
| `TASK-B02-pi-harness-loop-and-hooks.md` | **队员 B & 队长** | `packages/pi-audit-harness/` | `feat/pi-harness` | TypeScript `pi` 真实 LLM Tool-Loop、`CaseSandbox`、`StopGate` / `Compaction` / `SopEvolutionGate` 三大 Hooks 与回归评测 |
| `TASK-C01-synthetic-dataset-generator.md` | **队员 C** | `datasets/` | `feat/synthetic-cases` | 16 组带精确像素坐标框与仿真眩光/模糊退化的跨境商品材料生成器 |
| `TASK-C02-nextjs-audit-workbench.md` | **队员 C** | `apps/web/` | `feat/web-workbench` | Next.js 三栏取证工作台（展示 `pi` 变焦切图、Hook 拦截轨迹、BBox 呼吸灯高亮与回归大盘） |

---

## 2. 复制给 ChatGPT / Codex / Cursor 的标准提示词

上传 **`AGENTS.md` + `contracts/audit_schema.json` + `contracts/eval_schema.json` + 你的 `docs/tasks/TASK-xxx.md`**，发送：

```text
请作为资深 Agent Harness 工程师，严格阅读我提供的 `AGENTS.md`、接口契约 JSON Schema 与本次开发工单 `TASK-xxx.md`。

硬性约束：
1. 核心架构完全采用厂商中立的 `pi` 极简 Agent Loop + 隔离案件文件沙箱 + 进程内生命周期 Hooks，禁止引入 LangGraph 或任何云厂商强耦合 SDK。
2. 严格只修改工单指定目录内的文件，严禁改动 `contracts/` 下的字段名或枚举值。
3. 逐个输出完整可运行的代码文件（禁止使用省略号跳过核心实现），并附上本地启动与自动化测试验证命令。
```
