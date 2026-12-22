# EGAgent · 跨境电商商品审核与商家运营工作台

商家申报 EDU-753，包装上确实印了这个编号，为什么还会被驳回？打开运营工单 TKT-R010-001，查看同一张包装上的两个字段。主型号是 EDU-268，EDU-753 是兼容型号。运营人员可据此编辑答复、关联 FAQ，并把重复问题归入申报表单的改进需求。

| 入口 | 可复现的操作 |
| --- | --- |
| [运营工作台](docs/OPS_DEMO.md) `/ops` | 图片取证、工单分诊、补件版本、跨 SKU 拦截、需求跟踪、SQL 周报和 Excel 导出 |
| [审核工作台](docs/BUSINESS_REVIEW.md) `/` | 运行合成案例、查看审核运行轨迹、关联工单、版本回归与规则回滚。支持单签和批量文案预审 |
| [评测说明](benchmarks/o2/README.md) | 区分离线回放、基于缓存 OCR 的四规则执行、未支持单元和手填演练 |

## 复现 v7.1 运营演示

使用 macOS、Swift 编译器与 Vision、Python 3.10+、Node.js 24 和 npm。仅在有权使用[公开教学快照](https://github.com/xiaoyanhhh/O2_AI-----_---/tree/c5f5477abef3078986c8f77989da7a5463cb9154)时下载。仓库不分发原始题包、OCR 缓存或数据库。在全新克隆根目录执行以下命令。脚本按固定清单校验文件，只运行本仓库的处理代码。已有 local 目录时停止以保护本地数据。

```bash
mkdir -p tmp
curl -fL https://codeload.github.com/xiaoyanhhh/O2_AI-----_---/zip/c5f5477abef3078986c8f77989da7a5463cb9154 -o tmp/o2.zip
bash benchmarks/o2/reproduce.sh "$PWD/tmp/o2.zip"
npm ci --prefix packages/pi-audit-harness
npm ci --prefix apps/web
(cd packages/pi-audit-harness && npm test)
node --test services/ops-api/test/*.test.mjs
bash deploy/Start-Demo.command
```

打开 [运营台](http://127.0.0.1:19710/ops) 或 [审核台](http://127.0.0.1:19710/)。启动器仅绑定本机，保留终端窗口，Ctrl+C 停止。可选的单签 OCR 依赖本地 Docker 视觉镜像，可在启动前执行 `docker compose -f deploy/compose.local.yml build vision`。不使用 O2 数据时，可直接按下方 Docker 说明运行原有审核功能。

**数据与模型边界**　64 个公开教学单元中 16 个支持执行，其余 48 个单列。28 个咨询场景和 10 个测算 SKU 均为模拟。整案 CASE-001 使用合成预标注。启动器固定使用确定性审核和模板分诊，周报按 SQL 结果生成。未验证生产环境效果或模型相对增益。详见[验收记录](docs/VALIDATION.md)。

## 早期审核原型与演示


[产品演示（52 秒）](docs/presentation/assets/product.mp4) · [部署与审单（69 秒）](docs/presentation/assets/deployment.mp4) · [Agent 设计方案](docs/presentation/agent-design.pdf) · [演示素材与评测依据](docs/presentation/README.md)

针对跨境商品申报、标签与检测报告的审核原型。以 CASE-001 为例，纯棉申报与检测报告第 2 页的 4.2% 氨纶冲突。工作台支持查看原文和坐标、切换规则版本、试改规则并回归。

## 1. 已验证的能力

- [商品预审与补件](docs/BUSINESS_REVIEW.md) 支持输入或批量导入英文标题及卖点，按商品、色款和部位排查成分差异，导出本次处理意见。复测 473 个 Amazon ESCI 商品候选，10 个数字差异需核实。没有独立合规真值。
- 单签核验保留分行上下文，对里料、颜色例外和证据不足转人工。白底高对比文字单独复查清晰度。

- TypeScript 实现 pi 风格工具调用循环。按案隔离证据、规则与临时文件。模型可检索条款、读规则、查看局部放大结果和核对数值。三个 Hook 分别检查结案证据、折叠历史切图、校验规则变更。
- 16 个合成案件依赖配套标注，确定性回归零退化。LIVE 表示连接服务。模型对照单独运行。
- 单签核验页 /label 支持直接上传英文成分标签，独立 OCR 只读取图片。在 12 个新合成标签上，本地视觉模型直接判断、加入 OCR、再经比例与结案检查分别匹配预期 8、8、12 个。实拍和跨商品泛化待验证。
- 华为云适配器已在本地 ARM64 容器通过协议测试。真实知识库命中和云端部署仍待验证。

参见 [协作入口与参考项目](docs/COLLABORATION.md)、[总体计划](docs/MASTER_PLAN.md)、[复测命令与逐例结果](docs/VALIDATION.md) 和 [平台适配器](adapters/huawei-agentarts/README.md)。

## 2. 仓库架构（核心与外部平台彻底解耦）

```text
crossborder-audit-agent/
├── AGENTS.md                        # AI 编码全局宪法（给 ChatGPT / Codex / Cursor 必读）
├── contracts/                       # 【中立接口契约】audit_schema.json / eval_schema.json / mocks/
├── rules/                           # 【法规文件树】供 pi 沙箱按需 grep/read 的版本化跨境合规规则库
├── packages/pi-audit-harness/       # 【核心引擎 · TypeScript】基于 pi 范式的事件循环、沙箱与三大 Hooks
├── services/vision-worker/          # 【视觉算子服务 · Python】图像清晰度/眩光评分、高分裁切与 OCR 候选框检测
├── apps/web/                        # 【三栏取证工作台 · Next.js】BBox 呼吸灯定位、Harness Loop 轨迹与回归大盘
├── datasets/                        # 【合成基准集】16 组虚构跨境商品（包装/水洗标/反光铭牌/证书）生成器
├── benchmarks/o2/                  # O2 离线教学评测，已实现 4 条进阶规则
├── adapters/huawei-agentarts/       # 【可选比赛薄适配层】零侵入包装 /invocations 与 /ping 挂载至华为云 Runtime
└── docs/                            # MASTER_PLAN.md、面试通关手册 INTERVIEW_PLAYBOOK.md 与团队工单 tasks/
```

---

## 3. 本地运行

从仓库根运行以下命令，启动只绑定本机的独立版，无需云服务或模型密钥。

~~~sh
docker compose -f deploy/compose.local.yml up --build -d --wait
~~~

打开 [商品预审](http://127.0.0.1:13000/listings)、[英文标签核验](http://127.0.0.1:13000/label) 或 [整案工作台](http://127.0.0.1:13000/)。示例自带合成材料，外部文本独立导入。[业务手册](docs/BUSINESS_REVIEW.md) 提供输入样例、复核和导出方式。开发接口包含规则试改能力，请保留本机访问范围。手动分服务运行见 [复测步骤](docs/VALIDATION.md#复测步骤)。
