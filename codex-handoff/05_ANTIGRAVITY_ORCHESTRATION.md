# Antigravity 调度 CrossBorder Audit Demo

本文件补充现有 Demo 计划，供 Antigravity 在这台 Mac 上调用三个 Codex CLI 入口。用户提供的本次执行顺序为数据集 → 视觉服务 → pi 内核 → Web → 联调。沿用原来的账号分工，同一个工作目录同一时间只允许一个执行者写入。

## 启动前核对

1. 在 `/Users/iroha-p/Documents/ChatGPT/Project/crossborder-audit-agent` 打开项目。检查 `git status --short --branch`、当前提交和 `origin`，确认它们与本次任务相符。保留团队和用户已有改动。如发现同一工作目录有其他写入者，先明确交接。
2. 读取 `AGENTS.md`、`docs/MASTER_PLAN.md`、`codex-handoff/00_CODEX_MASTER_PLAN.md`、阶段对应提示词、冻结契约和 `rules/`。本次按下面的串行顺序工作。旧文档中的并行 worktree 指令留给并行实施时使用。
3. 将以下路径设为本次终端调用的 `CODEX_GO`。Antigravity 的非交互终端可能不加载用户的 zsh 别名。

```sh
CODEX_GO='/Users/iroha-p/Documents/ChatGPT/Project/ai-gateway-stack/scripts/codex-go'
"$CODEX_GO" 1 exec --version
"$CODEX_GO" 2 exec --version
"$CODEX_GO" 3 exec --version
"$CODEX_GO" 3 login status
curl --noproxy '*' --fail --silent --show-error http://127.0.0.1:8080/health
```

这些命令核对本机入口、第二个 Plus 的登录状态和网关可达性。模型生成的验收以实际阶段任务的结果为准。外层 Antigravity 沙箱若拦截本机 CLI、凭据存储或回环端口，按界面提示由用户确认相应命令。两个 Plus 保留各自的官方登录，入口 2 通过 Sub2API 和 WorkBuddy 使用 DeepSeek V4.1 Flash。让 CLI 自己使用已存的登录，无需读取或传递账号凭据。

## 阶段调度

用户放行本方案后，在仓库根目录依次执行。Antigravity 负责分派、复核结果和推进里程碑。每次只向一个 Codex 进程提交当前阶段的任务。`exec` 接收阶段指令，可从标准输入读取。同一个仓库通过文件、测试和提交继承状态。

| 阶段 | 调用入口 | 写入范围和对应任务 | 验收 |
| --- | --- | --- | --- |
| 1 · 合成数据 | `"$CODEX_GO" 2 exec -s workspace-write -` | `03_PROMPT_DEEPSEEK_FLASH_DATA_AND_WEB.md` 的 Part A。写 `datasets/` 和生成器同步的 `apps/web/public/samples/` | 16 组完整图片、坐标框和索引。检查前三组的契约兼容性、数据分布和生成耗时。 |
| 2 · 视觉服务 | `"$CODEX_GO" 3 exec -s workspace-write -` | `02_PROMPT_CODEX_PLUS_2_VISION_WORKER.md`。写 `services/vision-worker/` 和 `adapters/huawei-agentarts/` | `pytest -v` 通过。核对模糊与清晰样本的实测阈值、裁切及容差规则。 |
| 3 · pi 内核 | `"$CODEX_GO" 1 exec -s workspace-write -` | `01_PROMPT_CODEX_PLUS_1_PI_HARNESS.md`。写 `packages/pi-audit-harness/` | 类型检查、测试、三大 Hook 和 16 样本评测通过。保留离线确定性模式和可配置的真实模型接口。 |
| 4 · Web | `"$CODEX_GO" 2 exec -s workspace-write -` | `03_PROMPT_DEEPSEEK_FLASH_DATA_AND_WEB.md` 的 Part B。写 `apps/web/` | `npm run build` 通过。核对 16 案件、证据定位、回归界面和 SOP 回滚入口。 |
| 5 · 最终联调 | `"$CODEX_GO" 1 exec -s workspace-write -` | `04_PROMPT_FINAL_INTEGRATION_AND_DEMO.md`。按前三个服务的实际接口联调 | 验证三个关键案例、`/invocations`、`/api/v1/sop/evolve`、`/api/v1/eval/run` 和 Demo 启动命令，记录实测指标与测试模式。 |

每个 `exec` 的输入写明当前阶段、要读的提示词、可改路径、验收命令和上一步的交接记录。示例从项目根目录调用阶段 1：

```sh
"$CODEX_GO" 2 exec -s workspace-write - <<'PROMPT'
执行 CrossBorder Audit Demo 的阶段 1。按 AGENTS.md 和 codex-handoff/05_ANTIGRAVITY_ORCHESTRATION.md 工作，只执行 codex-handoff/03_PROMPT_DEEPSEEK_FLASH_DATA_AND_WEB.md 的 Part A。读取冻结契约和规则。仅修改 datasets/ 及生成器同步的 apps/web/public/samples/。完成后执行生成和 16 样本校验，汇报测试命令、结果、变更路径以及留给阶段 2 的问题。提交和推送由调度者统一完成。
PROMPT
```

## 阶段交接和发布

- 复核 `git diff`、变更范围、测试输出与实际接口响应。项目保持 `pi` + 隔离案件沙箱 + 进程内 Hooks 的架构，`contracts/` 字段和枚举冻结，华为适配留在 `adapters/huawei-agentarts/`。现有规则用于审核演示。
- 每阶段记录使用的入口、实际完成项、测试命令与结果、提交和下一步。中途停止时保留工作目录和改动，下一次从最后已验证的阶段开始。遇到登录、配额或上游故障，记录阻碍并等用户决定是否手动改派。新执行进程继续读取同一仓库的交接和差异。
- 按任务发布约定，由 Antigravity 在每个里程碑验收通过后统一提交并普通推送 `origin/main`。合并冲突、远程领先或校验不通过时保留本地证据并处理后再推进。联调服务结束后关闭本次启动的进程。
- 指标只填写实测结果。报告标注样本总数、运行模式、准确率、证据命中率、模糊拦截率、平均耗时、`regression_count` 和门禁结果。分别记录本地兼容接口验收和华为平台部署验收。
