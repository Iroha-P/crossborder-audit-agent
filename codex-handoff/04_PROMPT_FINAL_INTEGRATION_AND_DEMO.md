# 提示词 04：三路合流验收 & 12.15 初赛 Demo 端到端联调（交给任一 Codex Plus）

> **使用方式**：等 `feat/pi-harness`、`feat/vision-worker`、`feat/data-and-web` 三条分支都跑完验收并合并回 `main` 后，在主仓库 `/Users/iroha-p/Documents/ChatGPT/Project/crossborder-audit-agent` 发给任一 Codex Plus 执行最终端到端联调。

---

三条开发分支已合并到 `main`。请你作为集成测试与发布负责人，执行全栈端到端验收，确保系统可直接用于 **12 月 15 日华为 ICT 初赛 Demo 录屏** 与 **简历在线展示**：

1. **静态与单元测试全通**：
   - 运行 `cd services/vision-worker && pytest -v`
   - 运行 `cd packages/pi-audit-harness && npx tsc --noEmit && npm test`
   - 运行 `cd apps/web && npm run build`
2. **三服务联调实测**：
   - 依次在后台拉起 `vision-worker` (`8001`)、`pi-audit-harness` (`8000`)、`web` (`3000`)；
   - 用 `curl` 实测：
     - `GET http://localhost:8000/ping` & `GET http://localhost:8000/api/v1/cases`（确认返回全部 16 组案例）；
     - `POST http://localhost:8000/api/v1/audit/run` 分别测 `CASE-001` (`v1.0` -> `PASS`, `v2.0` -> `REJECT`)、`CASE-002` (`UNCERTAIN` + 含 `VISUAL_CROP_ZOOM` 与 `STOP_GATE_HOOK` 轨迹)、`CASE-003` (`PASS`)；
     - `POST http://localhost:8000/invocations`（验证华为 AgentArts Runtime 兼容入口 100% 正常）；
     - `POST http://localhost:8000/api/v1/eval/run`（验证 16 样本 `v1 -> v2` 回归报告中 `regression_count == 0`、`release_gate_passed == true`，并把实测准确率、证据命中率、模糊精准率和平均耗时打印出来，供队长直接填入 `docs/competition/submissions/初赛作品信息收集表_填写底稿.md`！）。
3. **修复联调中发现的任何 CORS、路径或字段不对齐问题**，清理临时后台进程，并给出一份 3 行命令的「录屏一键启动指令」。
