# 提示词 01：交给【Codex Plus #1】（负责 `packages/pi-audit-harness/`）

> **使用方式**：在 `wt-pi-harness`（分支 `feat/pi-harness`）打开 Codex Plus #1，直接把下面虚线内的全部内容复制发送。

---

你是本仓库的首席 Agent Harness 工程师。请先通读以下 4 份权威文档再动手改代码：
1. `AGENTS.md`（全局工程宪法，严格遵守目录边界与厂商中立原则）
2. `contracts/audit_schema.json` 与 `contracts/eval_schema.json`（唯一接口契约，严禁修改）
3. `docs/tasks/TASK-B02-pi-harness-loop-and-hooks.md`
4. `packages/pi-audit-harness/src/` 下现有全部骨架代码与 `rules/` 目录

### 本次任务目标（仅允许修改 `packages/pi-audit-harness/` 目录）
在现有 TypeScript 骨架基础上，实现**真正可运行、能直接支撑端到端 Demo 演示与单元测试**的 `pi` 领域 Agent Harness：

1. **完善 `src/harness.ts` 中的真实 `pi` Event-Driven Agent Loop**：
   - 支持双运行模式（由环境变量控制，确保有 Key 跑真大模型、无 Key 也能 100% 稳定演示）：
     - **真 LLM 模式**（当设置了 `OPENAI_API_KEY` 时，支持 `OPENAI_BASE_URL` 指向 DeepSeek / 华为云 MaaS / OpenAI，模型由 `OPENAI_MODEL` 指定）：运行真实的 `while (turn < 8)` Tool-Calling Loop，向模型暴露 4 个沙箱工具：
       1) `grep_rules(query)`（调用 `CaseSandbox.grepRules`）
       2) `read_rule_file(path)`（调用 `CaseSandbox.readRuleFile`）
       3) `inspect_visual_region(file_id, bbox, deglare)`（HTTP 请求 `VISION_WORKER_URL`，默认 `http://localhost:8001/api/v1/vision/crop-region`；若 8001 未启动则优雅降级本地计算）
       4) `run_tolerance_check(case_id, rule_version, declaration, extractions)`（HTTP 请求 `VISION_WORKER_URL/api/v1/vision/check-tolerance`，带本地降级）
     - 内置**反死循环保护**：最大 8 轮 + 相同工具相同参数连续重复调用熔断。
     - **离线确定性沙箱模式**（未设 `OPENAI_API_KEY` 时）：读取 `datasets/cases_index.json`（或 `contracts/mocks/audit_samples.json`）并真正调用 `CaseSandbox`、`vision-worker`（可用时）以及三大 Hooks，实时产出符合 `contracts/audit_schema.json` 的 `AuditResponse`（特别确保 `CASE-001` 在 `v1.0` 判 `PASS`、在 `v2.0` 判 `REJECT`；`CASE-002` 触发 `VISUAL_CROP_ZOOM` 后判 `UNCERTAIN`）。
2. **完整串联三大进程内 Kernel Hooks**：
   - 每轮工具返回后调用 `src/hooks/multimodalCompaction.ts`，将旧轮次切图折叠为 `<VerifiedVisualDigest />` 并在 `agent_trace` 记录节省的 Token 数；
   - 模型试图结案时调用 `src/hooks/stopGateHook.ts`：若缺 `EvidenceAnchor`、坐标越界、或核心材料 `clarity_score < 0.65` 却输出 `PASS`，**直接 Veto 阻断结案**，在真 LLM 模式下把错误作为 steering 消息打回下一轮循环重试（最多重试 2 次），并在 `agent_trace` 记入 `status: "VETO_RETRY"`；
   - 在 `src/server.ts` 中新增 `POST /api/v1/sop/evolve` 端点，接入 `src/hooks/sopEvolutionGateHook.ts`，演示“驳回违规放水批注”以及“修改 SOP 后若触发回归退化则自动原子回滚”。
3. **实现真正的批量版本回归评测引擎（`src/evaluator.ts` -> `POST /api/v1/eval/run`）**：
   - 遍历 `datasets/cases_index.json` 中的全部案例（16 组或当前全部可用案例），分别以 `v1.0` 和 `v2.0` 跑完 `runPiAuditHarness`，严格按 `contracts/eval_schema.json` 计算 `verdict_accuracy`、`evidence_hit_rate`、`uncertain_precision`、`regression_count` 与 `case_diffs`，确保 `regression_count === 0` 时 `release_gate_passed === true`。
4. **保持 `/invocations` 与 `/ping` 路由别名可用**（方便外层 `adapters/huawei-agentarts/` 零侵入对接）。

### 验收要求（你必须亲自执行命令验证通过后再结束）
1. 在 `packages/pi-audit-harness` 下执行 `npm install`（如需要）、`npx tsc --noEmit` 与 `npm test` 全部通过；
2. 新增测试覆盖：`StopGateHook` 拦截低清晰度 `PASS`、`MultimodalCompactionHook` 折叠 Token、`SopEvolutionGateHook` 回归退化自动回滚、以及 `/api/v1/audit/run` 和 `/api/v1/eval/run` 返回结构 100% 符合 `contracts/` Schema。
3. 完成后汇报修改文件列表、测试输出和本地启动命令。
