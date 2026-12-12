# CrossBorder Audit Harness

在本目录使用 Node 20+。

```sh
npm install
npm run typecheck
npm test
npm start
```

`PORT` 默认 8000，`VISION_WORKER_URL` 默认 `http://127.0.0.1:8001`。配置 `OPENAI_API_KEY` 后，审核接口使用 OpenAI 兼容的 Chat Completions 工具循环。可用 `OPENAI_BASE_URL` 指定 API 基址，用 `OPENAI_MODEL` 指定模型。默认使用 OpenAI 的 `gpt-4o-mini`。审核运行最多 8 轮，StopGate 最多回送两次纠偏。模型请求失败或用尽轮次后，Harness 会核验并使用确定性结果。

未设置密钥时，审核直接使用确定性沙箱。视觉服务可用时调用扫描、裁切和容差接口。服务离线时，本地读取案件 sidecar 和所挂载的图片，对 PNG 做 2.5× 裁切增强。此时清晰度来自逐块 sidecar，增强后的图片可供人工检查。Demo 样本以 2026-12-11 为证书时效基准。

## 阶段 4 接口

| 方法与路径 | 约定 |
| --- | --- |
| `GET /api/v1/cases` | 返回 `datasets/cases_index.json` 的 `{total, cases}`。每项包含完整 `request` 和两个版本的预期裁决。 |
| `POST /api/v1/audit/run`、`POST /invocations` | 接收冻结契约的 `AuditRequest`，返回 `AuditResponse`。`GET /ping` 返回 `{"status":"Healthy"}`。 |
| `GET /api/v1/audit/crops/:id` | 返回 PNG。进程保留最近 32 张切图。 |
| `POST /api/v1/eval/run` | 请求示例为 `{"baseline_version":"v1.0","candidate_version":"v2.0"}`。可传 `case_ids`；省略或空数组时运行全量。 |
| `POST /api/v1/sop/evolve` | 接收人工批注和可选的候选规则 Markdown，返回审批状态及回归结果。 |

审核返回完整的 `agent_trace`。前端可按 `step_order` 播放轨迹，按 `status === "VETO_RETRY"` 显示结案拦截。裁切步骤可带 `visual_region`，字段为 `file_id`、`page`、`bbox`、`post_crop_clarity`、`is_legible` 和可选的 `crop_url`。相对 URL 以 Harness API 基址解析。Compaction 步骤可带 `estimated_visual_tokens_saved`，用于展示折叠前后的估算。证据框使用原页的归一化坐标，页码从 1 开始。待定补件锚点可用空引文和置信度 0 提示定位。

评测始终使用确定性沙箱，即使已配置模型。准确率按各版本预期裁决比较。证据命中率按案件计，要求所有找到的规则均有锚点，且材料、页码、坐标和引文通过 sidecar 对照。没有预测 `UNCERTAIN` 的子集将该精确率记为 0。平均耗时为逐案墙钟耗时取整。候选裁决或证据偏离样本即记为 `REGRESSION_FAILURE`；符合预期的策略变化记为 `EXPECTED_POLICY_SHIFT`。

### SOP 演示

请求字段为 `targetRuleFile`、`reviewerFeedback`、可选的 `proposedMarkdownContent`。演示规则路径为 `rules/apparel/B001-fiber.md`。候选提交完整 Markdown，允许收紧 v2.0 的混纺容差，保留纯纤维零容忍和其余条款。服务独立核验候选，审核中途继续使用原先的规则快照。

- 批注要求「强制放行」时返回 `REJECTED_NOISY_FEEDBACK`。
- 把混纺条款的 `±3%` 改成 `±0%` 时，现有合规样本会退化，返回 `ROLLED_BACK_ON_REGRESSION`。
- 从原始条款改为 `±2%` 时，候选通过全量回归并返回 `COMMITTED_ZERO_REGRESSION`。

响应包含 `committed`、`status`、`critique_reason` 和 `regression_count`。进入回归的提案还可返回 `evaluation`，结构同评测接口，基线和候选均使用 v2.0。通过的提案仅在当前 Harness 进程生效，重启会从冻结的规则文件重新加载。
