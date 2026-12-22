# EGAgent 协作说明

v7.1 由 Gemini Neon 辅助实现，Codex 负责独立复测。先看[启动说明](OPS_DEMO.md)和[验收记录](VALIDATION.md)。运营服务使用独立 SQLite 库。内核、规则、评测保护清单的修改应独立复核。公开开发集和缓存保留在本地，禁止提交原件、凭据或内部工单。

## 历史交接 · v6.1


2026-12-13 · [主计划 v6.1](MASTER_PLAN.md) 首批已获批，以下分工为建议。当前由本会话 Codex 执行，未调用其他账号代为验收。主线优先完成业务工程，比赛由封存副本处理。先读 [目录规则](../AGENTS.md)、[旧版验收](VALIDATION.md)、[评测协议](EVAL_BENCHMARK_DESIGN.md)和[复核摘要](GEMINI_FEEDBACK.md)。

## 从哪里开始

只有一个项目 Git 仓库 [Iroha-P/crossborder-audit-agent](https://github.com/Iroha-P/crossborder-audit-agent)。封存版本为本地 competition-prelim（ef454ff），main 持续迭代。未推送，本地 origin/main 记录为 c22b34b。只克隆远端会缺少 O2、商品预审、标签改进、独立部署和新报告。用同一份本地快照开展评审，提交建议时给出相对路径、改动依据和复测方式。合并前比较每个文件的起始哈希，避免覆盖另一个人的更新。

| 相对路径 | 内容与协作边界 |
|---|---|
| AGENTS.md、README.md、.github/workflows | 贡献约定、启动方式和 CI。CI 未覆盖全部本地实验 |
| contracts/ | 原型接口与 mock，保持冻结 |
| rules/ | 5 个项目专项规则和通用 SOP。纤维 B001 与 O2 桌面灯 B001 不通用 |
| datasets/ | 16 组自建合成案件、12 张标签、3 张边界图及生成脚本 |
| apps/web/ | Next.js 审核界面、单签、商品预审、静态样本镜像。镜像无需重复计数 |
| packages/pi-audit-harness/ | TypeScript 内核、Hooks、评测和 ESCI 复测脚本 |
| services/vision-worker/ | Python 视觉与 OCR 服务、回归测试 |
| benchmarks/o2/ | 本项目编写的离线评测、Swift OCR 和测试。local 为原始材料与逐条输出 |
| adapters/huawei-agentarts/、deploy/ | 适配器、镜像和本地部署。独立版本机 Web 13000、API 18010、视觉 18011 |
| docs/ | 计划、验收、评估、业务手册、任务和比赛材料。含联系方式的交付件只在本机 |
| codex-handoff/ | 旧版分工与历史提示，供追溯 |
| tmp/ | 本机原始数据、模型、工具、版本快照和临时文件。清理前逐项核对 |

## 参考项目与取舍

以下五个实现的源码对标来自负责人转交的 Gemini 联网复审。本轮 Codex 核对本项目与 Pi 版本接口。没有独立复现这些项目的成绩，不采用作者分数作比较，不复制整仓或自称完成对方实现。

| 项目 | 吸收的设计 | 取舍和验证 |
|---|---|---|
| [6Asmile/sightline-audit](https://github.com/6Asmile/sightline-audit) | 真 Pi 接口、工具注册、证据登记、固定状态、外层回退和补拍复审 | 先测顺序、取消及唯一终结。保留轻量 Web 与 SQLite，不引入 PostgreSQL、Electron 或通用编程工具 |
| [lyly-RMB/audit-agent](https://github.com/lyly-RMB/audit-agent) | 分离结构和内容问题、字段要求及 SQLite 记录 | 用无关文字、错部位和缺页检验。只保留跨类目算子 |
| [fashenjing22/o2-audit-officer](https://github.com/fashenjing22/o2-audit-officer) | 型号、日期、单位、版本和来源的显式表示 | 同一规范值配不同原文做边界测试，排除台灯版式和几何特化 |
| [JiaXiangting321/ai-product-auditor](https://github.com/JiaXiangting321/ai-product-auditor) | 分开模型调查与规则核验，区分 repair 和 protected | 复核实载摘要、哨兵和两集回放。补上独立持久化和多轮调查 |
| [Wenshan-Jin/shein-o2-ai-product-reviewer](https://github.com/Wenshan-Jin/shein-o2-ai-product-reviewer) | 冻结输入和预测，结构校验后核内容 | 单列错误、缺证和不支持。无关引文不得因坐标吻合而得分 |
| [xiaoyanhhh/O2_AI-----_---](https://github.com/xiaoyanhhh/O2_AI-----_---) | O2 社区教学材料来源 | 已按清单验证，使用现有快照 |
| [shhaaprpky9121/Hackathon001](https://github.com/shhaaprpky9121/Hackathon001) | 第二份目录，交叉检查材料版本 | 已比对 169 个对象，无需下载重复题包 |
| [amazon-science/esci-data](https://github.com/amazon-science/esci-data) | 商品搜索语料和数据出处 | 按商品与重复文本分组。搜索相关性标签不用于合规判定 |

当前无需克隆上述仓库。只有在单项复现实验有了明确输入、衡量方式和对照基线，且公开说明不足以解决问题时，才考虑取对应模块及测试。届时固定版本并标明来源、许可与修改。优先复用现有运行时，避免引入另一套服务或用参考答案生成预测。

## v6.1 实施清单

`H` 代表 `packages/pi-audit-harness/`。所有新文件名均为建议路径。池二负责唯一集成，池一负责前端与走查，池三负责评测和封存参考。角色按实际能力及项目目录授权确认，Gemini 只读复审，队长负责规则、审批和最终验收。同一工作目录串行写入。独立副本可并行，合并前核对起始摘要。每包提交复现命令、失败输入、前后差异、未测项与上次通过的版本。

### 首批可启动工作包

| 编号 / 预计人时 | 依赖与写入边界 | 执行动作与交接标准 |
|---|---|---|
| B0 · 池二 2–4 | 从 [主计划第 3 节](MASTER_PLAN.md) 核定清单，队长确认基线 | 创建共同提交、封存分支和分离的复演副本。记录 SHA、排除资产和验证结果。禁止整库重置或自动推送 |
| E1 · 池三 4–6 | B0 固定 B 后。`benchmarks/o2/test_evaluate.py`、新建独立测试夹具及冻结清单 | 固定 repair / protected 和三项标注。构造空引文、同页无关、错页、重复、混 SKU、异常、1 kg 对 990/989 g。区分应当通过的对照和应暴露的缺陷，记录哪些只能在函数级复现 |
| E2 · 池三 6–10 | E1 后。`benchmarks/o2/evaluate.py` 与新评分模块 | 分离预测与评分，补 R041 归属前置检查。以显式缺证类型替代字段读取抛出的通用 ValueError，非预期异常记执行失败。保留旧定位值作并列参考，补字段召回和整案充分率。池二对比旧报告，业务复核人确认预期 |
| H1 · 池二 8–12 | 与 E2 共用冻结的字段语义。`H/src/harness.ts`、`model.ts`、`hooks/stopGateHook.ts`、`H/test/hooks.test.ts` | 先用模拟端点记录初始请求和工具回传，证明参考结论可见，再删除两处判定泄漏。门禁缺上下文时拒绝确定结案。模拟请求逐轮检查。池三独立复测缺参考误放和换款误判。若注册表尚未接入，未验明的引用先转人工 |
| D0 · 池三与业务复核人 2–4 | B0 后可独立准备。`benchmarks/apparel/` 只放抽样和清单格式，原始输入、参考与分组映射留受控本机目录 | 核实可用未见组数、来源与许可，登记已见排除表及拍摄方案。不能满足 30 个则报差额，不打开盲测答案。工时不含拍摄和标注 |

以上约 22–36 人时，按已有环境估算，不含外部等待。优先从 B0 与 E1 启动。若时间不足，完成反例和证据修复后再做框架试验。池一可在独立副本复核旧界面，不修改主线。

### 后续文件边界

| 阶段 | 建议写入者与路径 | 独立复核 |
|---|---|---|
| W2 调查循环 | 池二在 `H/src/tools/` 增加 ToolRegistry、AuditEvidenceRegistry、读页和提交工具，`H/src/loop/` 放 LoopDriver 与 fallback。调整 harness、model、types、hooks/multimodalCompaction.ts 及测试 | 池三检查严格入参、读页顺序、终结、超时、迟到回包、预算和跨案缓存。替换旧测试中固定四工具、自由 JSON、节省量大于零的假设 |
| W2 Pi 可选试验 | 池二在独立副本的 `experiments/pi-driver/` 使用独立锁和 Node 24，避免主包 `src/` 编译时提前引入 Pi | 通过驱动等价测试再提议改 `H/package*.json`、`H/Dockerfile` 和 `.github/workflows/ci.yml` 的内核任务。初赛镜像和 Web 构建不随动 |
| W2–W3 存储与发布 | 池二在 `H/src/storage/`、`H/src/server.ts`、`H/src/hooks/sopEvolutionGateHook.ts`、`H/src/evaluator.ts` 和测试中实现。必要时仅给 `deploy/compose.local.yml` 添加本机数据卷 | 先验证 SQLite 驱动与目标 Node、Alpine 和持久卷兼容。另一执行者演练重启、重复、旧父版本并发、规则损坏和恢复。备份原库后测试迁移 |
| W3 案件体验 | 池一经前端负责人授权修改 `apps/web/src/app/` 的工作台、listings、label 及案件详情，`src/components/audit-panels.tsx` 与前端内部类型 | 池二按六种情形复测。不可显示估算节省量。保留旧入口，失败可切回只读展示 |
| W4 对照 | 池三维护 `benchmarks/apparel/` 及 `docs/eval_reports/` 脱敏汇总。池二运行冻结驱动，仅提交预测。池一验证人工耗时和可回查性 | 参考独立保存，预测封存后评分。Gemini 只读核查反例和分母，负责人独立讲解与修复一次失败 |

**默认不改** `contracts/`、`rules/`、`adapters/huawei-agentarts/`、`services/vision-worker/` 和旧报告。状态、凭证和 usage 先走内部对象与独立记录，旧协议无法表达执行失败时返回显式错误，不伪造业务判定。没有授权不交换客户原件、密钥或会话。不得让同一人同时修改预测、参考并独自批准结果。

### B0 复演检查

在分离副本使用匹配的依赖和独立环境。先核对本机 13000、18010、18011 端口及 Compose 项目归属。与原服务冲突时先安排隔离端口或空闲窗口，不停止其他人的进程。下列为标准复演命令。本次改用独立端口及临时 Compose 文件，细节见[验收记录](VALIDATION.md)。

~~~sh
git rev-parse HEAD competition-prelim
(cd packages/pi-audit-harness && npm ci && npm test)
(cd apps/web && npm ci && npm run build)
(cd services/vision-worker && python3 -m pytest -q)
docker compose -p egagent-prelim -f deploy/compose.local.yml config --quiet
docker compose -p egagent-prelim -f deploy/compose.local.yml up -d --build --wait
HARNESS_PORT=18010 node packages/pi-audit-harness/scripts/check-label.mjs
~~~

核对两个 SHA 一致、16 案双版本、12 张单签、CASE-001 证据及 `/`、`/listings`、`/label` 三入口。按[旧版记录](VALIDATION.md)区分真实 OCR 与预标注，记录镜像及浏览器结果。原始 O2 数据在 Git 外，副本没有授权数据时保留跳过说明。结束后仅关闭本次创建的独立 Compose 项目。

### 快速检查

在仓库根目录用 Python 3.10 或更高版本执行。第一条命令无需 O2 题包。复测已有 16 个 O2 单元需要本地数据和 OCR，见[O2 复测说明](../benchmarks/o2/README.md)。v5 证据包用于只读核查。运行测试要使用本地工作区或包含全部必要依赖的开发快照。

~~~sh
python3 -m unittest discover -s benchmarks/o2 -p 'test_*.py'
git status --short
~~~

在无 .git 的协作包中跳过第二条。真实账号、商家信息、联系方式和云密钥不写入协作文档。
