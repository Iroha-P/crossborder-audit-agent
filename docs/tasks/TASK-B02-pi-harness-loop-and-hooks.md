# TASK-B02: TypeScript `pi` 核心 Agent Loop、沙箱工具链与三大生命周期 Hooks 深化

- **Owner**: 队员 B & 队长
- **Target Directory**: `packages/pi-audit-harness/`
- **Required Context Files**:
  1. `AGENTS.md`
  2. `contracts/audit_schema.json` & `contracts/eval_schema.json`
  3. `packages/pi-audit-harness/src/harness.ts`, `src/sandbox.ts`, `src/hooks/*.ts`
  4. `rules/INDEX.md`

## 1. 任务目标
在现有 `packages/pi-audit-harness/` 可运行骨架上，打通**真实 OpenAI-Compatible 大模型（支持 DeepSeek-V3 / Qwen2.5-VL / OpenAI / Claude）的事件驱动 `pi` Agent Loop** 与 **批量版本回归评测引擎**：

1. **原生 `pi` Event-Driven Tool Loop (`src/harness.ts`)**：
   - 当配置了 `OPENAI_API_KEY`（及 `OPENAI_BASE_URL`、`OPENAI_MODEL`）时，运行真实的 `while (turn < MAX_TURNS)` 工具循环（未配置密钥时保留确定性沙箱执行模式，确保离线演示 100% 可用）。
   - 向模型仅暴露 4 个精炼沙箱工具：`grep_rules`、`read_rule_file`、`inspect_visual_region`（调用 `vision-worker:8001` 局部放大去眩光）、`run_sandbox_tolerance_check`。
   - 接入反死循环保护（最大 8 轮 + 相同工具相同参数重复调用熔断）。
2. **三大进程内 Kernel Hooks 完整串联**：
   - 每轮工具返回后触发 `MultimodalCompactionHook` 折叠旧轮次已核验图像的 Base64 数据并统计节省的 Tokens；
   - 模型尝试输出最终 JSON 结案时触发 `StopGateHook`：若缺 `EvidenceAnchor`、坐标越界、或低清晰度（`<0.65`）强行判 `PASS`，**直接阻断结案（Veto Stop）并将错误原因作为 `user` steering 消息打回下一轮循环自修**（并在 `agent_trace` 中记录一次 `VETO_RETRY` 事件，前端展示极其惊艳！）；
   - 提供 `POST /api/v1/sop/evolve` 端点串联 `SopEvolutionGateHook`（核验人工批注合法性 -> 沙箱修改规则 -> 跑回归门禁 -> `regression_count > 0` 自动原子回滚）。
3. **16 样本批量回归评测 (`POST /api/v1/eval/run`)**：
   - 遍历 `datasets/cases_index.json` 对比 `v1.0` 与 `v2.0`，严格按 `contracts/eval_schema.json` 输出 `EvalRunResponse`。

## 2. 验收标准
- `cd packages/pi-audit-harness && npm test` 覆盖三大 Hooks 单元测试与 JSON Schema 合规校验全部通过。
