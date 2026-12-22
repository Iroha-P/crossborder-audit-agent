# 智审跨境可复现验收记录

## 2026-12-22 · v7.1 本机运营演示验收

**本地模板演示通过，线上业务效果及真实模型增益未验证。** Antigravity 的 Gemini Neon Extra High 实施并完成三轮返工，Codex（GPT-6）独立复验。基线为 5a0d4a0。执行方式见 [演示说明](OPS_DEMO.md)。

| 项目 | 结果和限制 |
|---|---|
| T01、T07 | 原内核、视觉与 O2 结果见下文。新版生产构建通过。停运营服务后原三页 HTTP 200，两条审核入口均驳回 CASE-001 v2.0。16 案双版本回归通过，噪声反馈被拒，退化提案回滚。冻结契约及保护集无修改。 |
| T02 | 初始化两次均为 64 个单元、27 条证据、28 个模拟工单。按编号、版本、引文逐条核对。缓存 OCR 重跑四规则与回放同结论。未支持 48 个。 |
| T03、T04 | 浏览器实测 R010 分诊、编辑确认、FAQ 审批、补件、跨 SKU 阻断、SQL 周报。返工后相同事件键重发不重复写入，伪造与跨案证据拒绝，手填补件不再映射原图或允许正式放行。运行时只验模板，不宣称模型已上线。未独立盲评或全面测试超时。 |
| T05 | SQL 空周、去重、缺值、采纳率和贡献额手算核对。修复 SQLite 排序及演练混入基线问题。工作簿 5 表，28 个工单 ID 和 10 个 SKU 公式缓存与 SQL 对账，含 3 个异常值。openpyxl 提示缺默认样式，未在 Excel 客户端重算。 |
| T06、T08 | 一键脚本启动本机四服务，复用遗留视觉容器的重启路径通过。浏览器双向联动，运行编号一致。人工改判后原始 REJECT 不变，导出候选脱敏。合成内核工单排除后真实工单为 0，比例 N/A。无线上数据和备份录屏，静态案例页仅在本机保存。 |

运营测试命令为 `node --test services/ops-api/test/*.test.mjs`，最终 8/8。独立隔离库脚本 17 项检查通过。留存于本机 tmp/qa71 的 flow.log、ops-final.log、sqltest.py、o2test.mjs、compat.mjs。独立脚本使用临时测试端口，不直接针对演示库执行。

## 2026-12-22 · v7.1 执行前基线

Antigravity 界面选择 Gemini Neon Extra High 开发，Codex（GPT-6）独立测试。基线 5a0d4a0，Node 24.23.0。以下结果限原工程。日志与隔离副本在本机 tmp/qa71，未提交原始数据。

- 内核 npm test 21/21，视觉服务 .venv 下 python -m pytest -q 40/40（Starlette TestClient 依赖弃用警告），O2 python3 -B -m unittest 14/14，regression.py 保护项 12/12，旧版 Next.js 生产构建通过。
- git archive 基线内核以 deterministic 选项运行。两条审核入口 CASE-001 v2.0 均为 REJECT。双版本各 16 案零退化。分别拒绝噪声反馈、检出 1 例退化并回滚。此处整案使用合成预标注，不能代替图片 OCR 评估。
- 本机原生视觉服务缺 Tesseract，单签接口返回 503。改为本地 crossborder-local-vision 镜像挂载当前视觉代码，check-label.mjs 12 张通过，check-business.mjs 与历史 business-v1.json 一致，含 473 个 ESCI 候选及 3 张边界图。
- 逐条核对 O2 输入、预测键、版本、证据页和坐标范围。64 个不同单元，3 通过、5 驳回、8 不确定、48 未支持。以上为预测分布，不能用作正确率。

## 2026-12-13 v6.1 首批执行

本轮由 Codex（GPT-6）实施及自测。另一名工程师的独立验收、负责人本人演示及云端验收未完成。初赛封存版与主线以下分开记录。无远端推送。

### 初赛封存 B0

- 本地分支 competition-prelim 固定于 ef454fffbd6684a81d30c556789b01f632e73310。相邻目录 crossborder-audit-prelim-check 为分离 HEAD 复演副本。未将个人交付件、模型或原始外部数据纳入 Git。分支保留当时待审的计划，进度以主线记录为准。
- 本机 Node 24.23.0。离线 npm ci 缺少缓存，核对锁文件后使用原项目本机依赖副本。内核 18 项、视觉 40 项通过，Next.js 构建成功。测试需要允许绑定本机回环地址。首次用严格工作区权限导出时容器无法读契约，在独立副本恢复标准只读可见的 Git 文件模式后，重新构建成功。
- 从封存副本独立构建三容器，工作台 13100、API 18110、视觉 18111。三个网页路由 HTTP 200，未完成浏览器人工交互验收。check-label.mjs 12/12，check-business.mjs 的 473 条、3 张边界图和回归结果与原汇总一致。两个版本各 16 个预标注合成案件，退化 0。测试容器已关闭，保留原本机服务。独立镜像及复验记录在本机 tmp/collaboration/exec61 下。
- 单独构建 egagent-runtime:ef454ff，linux/arm64，镜像 SHA-256 为 03a0ee6d8294e4fc273c1042a424e5422772c2e45637bc8b60baf4f95949d574。待启动就绪后用适配器脚本复测，GET /ping 返回 Healthy，POST /invocations 的 CASE-001 v2.0 返回 REJECT，B001 指向第 2 页 4.2%。仅核验本地协议，使用预标注。
- 个人工作区保留 5 页 Word 待补图稿、同版 PDF 和 239 秒 1080p 合成语音演示。核对图 3、图 4 原字节与 275 字介绍。已渲染文档并检查视频分镜和解码。云端真实截图、授权合照和平台及页面操作录屏未齐，未提交。控制台审批状态待复核。

### 主线 E1 / E2 / H1 / D0

- 首先用构造输入复现错 SKU 仍通过、执行错误未隔离、缺少独立参考仍能确定结案及模型预喂。O2 测试 14 项通过，覆盖缺证、1% 边界、错页、错字段、重复、异常隔离、归属冲突及 OCR 不得自行声明归属。复跑用原本机 OCR 与校验通过的教学资料，未重新识别或训练。
- [逐项计数](eval_reports/o2-v61.json)显示已执行 16 单元，正确 12，另 48 个未实现。12 个原先正确单元的结论和引文位置摘要一致。旧定位值 21/27，字段支持 19/27，必需字段覆盖 19/29，证据齐全 8/12 个参考可明确判定的单元。分母不同，不能直接当成新旧系统准确率变化。参见 [O2 复测](../benchmarks/o2/README.md)。
- 内核 npm test 通过 21 项。移除初始请求和工具返回中的程序裁决，改用 read_page。按本次运行核对已读页，拒绝未经核验的确定判定、无关成分引文及未读页引用。多次拒绝或重复工具熔断后转人工。用模拟端点检查多轮请求及未读页。未运行真实模型增益对照，完整工具注册与终结、持久化仍属于后续工作。
- [文本准备](eval_reports/apparel-candidates-v61.json)固定种子复跑摘要一致。筛到 30 个候选，确认盲测组为 0。原文与映射保存在本机，未调用外部模型。见[实拍建档与筛选说明](../benchmarks/apparel/README.md)。


## O2 外部教学集验证 2026-12-13

[本地运行说明](../benchmarks/o2/README.md)和[汇总](eval_reports/o2-development.json)。校验 168 个文件，读取 64 个单元对应的 93 页原图。4 条进阶规则覆盖 16 例，12 例与参考一致，4 例误转人工。48 例尚未评分。独立标注 2/3，证据行匹配 21/27。放大复读没有改变结论。6 项单元测试通过。此轮为离线诊断。

2026-12-13，北京时间。基于 c22b34b 的本地增强版。三项验收标准见 [总体计划](MASTER_PLAN.md)。合成案件、合成标签和 Amazon ESCI 公开商品文本分开统计。团队在提交前需独立核对规则、署名和素材授权。

## 12 月 13 日业务版

Python 40/40，TypeScript 18/18，Next.js 生产构建通过。独立 Compose 环境在本机 13000、18010、18011 运行，复测结果与原生进程一致。12 个既有单签通过，3 个新增合成边界案例符合修复预期，整案 16 个两版本全量回归无退化。473 个公开文案候选按上下文分流，十条数字差异均保留。详见 [操作与复测](BUSINESS_REVIEW.md)、[业务结果](eval_reports/business-v1.json)。浏览器权限拒绝访问 13000，本次只核验构建、服务启动和审核接口，页面交互、浏览器导入导出尚待人工复核。

下列模型对照和 ARM64 协议测试在 12 月 12 日完成。历史实验保留当时的代码哈希。后续独立修改 OCR 和审核条件，没有重跑模型推理，不能将历史推理结果作为本次修改的增益。

## A　不读标注的单张标签核验

上传 PNG 或 JPEG 原始字节 → 视觉服务校验、纠正方向、重新编码 → Tesseract 5.5.0 英文单块模式返回文字、归一化行框、词置信度最小值和清晰度 → 审核服务比对 B001 v2.0 单纤维申报并检查结案证据。接口不接收样本编号、文件路径和标准答案。工作台 /label 可查看原文并定位。独立于原 16 案材料扫描。

- [12 张固定输入](../datasets/label-probe/manifest.json)，4 种版式，每种含一致、冲突、缺比例各 1 张。比例行图像清晰度和置信度要求均至少 0.65，合计须为 100%。12/12 HTTP 返回符合预期，8 个确定结论均有有效坐标和百分比原文。另测错误类型、损坏图片、不支持的申报和超限请求，均被拒绝。依赖不可用返回 503，交人工复核。
- 边界为单页英文标签、四种纯纤维申报。核验 OCR 读出的比例行及相邻上下文，未检测所有潜在漏行、反光和伪造材料。没有人工框真值，未测 IoU。加入 OCR 前预检过前三张样本的文字与坐标，整批用于工程验证。无真实商家数据、独立盲测或实拍结论。

## B　相同输入的真实模型对照

[逐例记录与源文件摘要](eval_reports/label-probe-v1.json) 保存输入哈希、参数、提示、原始响应、OCR 框、工具判定、拦截原因和耗时。每张图片先 A 再 B。模型仅接收图像、申报和规则提示，B 另加 OCR 原文。未训练、未微调、无外部模型费用。C 复用 B 的响应和 OCR，加比例校验及 StopGateHook，冲突转人工。共 24 次真实模型调用，0 次请求失败。C 未单独调用模型，也未测试全部三个 Hook 的独立效果。

| 组别 | 与预期一致 | 应拒却放 | 应过却拒 | 缺比例却放 | 转人工 | 平均 / P95 (ms) | 返回的总 token |
|---|---:|---:|---:|---:|---:|---:|---:|
| A 直接看图 | 8/12 | 0/4 | 0/4 | 1/4 | 0/12 | 1433 / 1913 | 4147 |
| B 加 OCR | 8/12 | 0/4 | 0/4 | 1/4 | 0/12 | 258 / 312 | 4438 |
| C 再核验证据 | 12/12 | 0/4 | 0/4 | 0/4 | 4/12 | 258 / 312 | 复用 B，新增 0 |

B 含 OCR 时间，C 含 B 和本地检查。B 固定第二次调用，服务端可复用图像缓存，不据此声称加速。P95 为最近秩法，本次等于最大值。未统计本地电耗。模型与规则都接触过相同业务定义，未做跨版式留出。仅使用规则的 A 项接口也达到 12/12，未证明引入模型优于规则，暂保留确定性主线。

**错误复盘**　probe-09 仅写 COTTON，两次模型调用均误放。probe-03、06、12 缺百分比，两次模型均直接拒绝。OCR 没能改变这四个判断。比例不全时，规则返回 UNCERTAIN，结案检查拦截四个确定性结论。后续应单独收集容易漏读数字、含多个部位和光照不均的授权实拍，独立标注后再评估。不要继续调这 12 张图来证明泛化。

## C　部署与原有回归

- 12 月 12 日基线 Python 39/39，TypeScript 12/12，Next.js 生产构建通过。[16 案复测](eval_reports/regression-v1-v2.json) 两版分别匹配各自预期、退化 0，本轮 104 / 100 ms。图 4 是另一次本地运行的 55 / 55 ms。版本间预期可以不同。整案使用配套标注，指标只验证工程回归。SOP 的 0% 试改为另一独立场景，会触发 1 案退化并回滚。
- 本机 Linux ARM64 镜像 egagent-runtime:rc1，构建摘要 sha256:a47f931264fb72faebef03ac9578df48c9533c2da9dc5aea3a6b1f164a9dfc2f。/ping 返回 Healthy，/invocations 返回 CASE-001、v2.0、REJECT 和报告第 2 页的 4.2% 引文。独立运行时未连视觉服务，执行轨迹明确标识 sidecar。新单签接口只在本地三服务提供。平台知识库命中和云端托管调试待公测获批。
- 已修正 deploy/docker-compose.yml 中缺失的内核镜像构建文件和视觉构建目录。docker compose -f deploy/docker-compose.yml config --quiet 和三项服务镜像构建通过。隔离网络内抽测页面 HTTP 200、实际 OCR 和 CASE-001 成功。停止视觉服务后单签返回 503 与 UNCERTAIN。运行时空请求对象和重复材料返回 400，超限返回 413。Caddy 端口仅绑定回环，未启用网关或验证 HTTPS。下列命令可独立运行。

## 复测步骤

以下为分服务开发模式，与独立 Compose 两者选一，避免重复占用 13000。在仓库根目录分别开终端。需 Docker、Node 20+、npm 和 Python 测试环境。Node 实测 v24.23.0。下列端口与原 3000、8000、8001 演示隔离，已运行时跳过相应启动步骤。

~~~sh
docker build -f services/vision-worker/Dockerfile -t egagent-vision:ocr .
docker run --rm -p 127.0.0.1:18001:8001 egagent-vision:ocr
~~~

~~~sh
cd packages/pi-audit-harness
npm ci && npm test
VISION_WORKER_URL=http://127.0.0.1:18001 node --input-type=module -e 'import {createHarnessServer} from "./dist/src/server.js"; createHarnessServer(undefined,{deterministic:true}).listen(18000,"127.0.0.1")'
~~~

~~~sh
cd apps/web
npm ci
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:18000 ./node_modules/.bin/next dev --hostname 127.0.0.1 --port 13000
~~~

~~~sh
node packages/pi-audit-harness/scripts/check-label.mjs
curl -fsS -H 'Content-Type: application/json' -d '{"baseline_version":"v1.0","candidate_version":"v2.0"}' http://127.0.0.1:18000/api/v1/eval/run
(cd services/vision-worker && .venv/bin/python -m pytest -q)
~~~

模型实验使用 llama.cpp b13171（88405c1af），ggml-org/Qwen2.5-VL-3B-Instruct-GGUF，修订 5037fcf163dd95d1e41d1974465f0898ed108ca2。分别核对权重和投影 SHA-256。权重单独存放，不加入仓库或镜像。

~~~text
d02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12  Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf
980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904  mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf
~~~

在权重目录启动服务，另开终端从仓库根运行对照。需要 18001 和已编译的 TypeScript。只对照固定输入，不发送用户上传的内容。

~~~sh
llama-server -m Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf --mmproj mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf --host 127.0.0.1 --port 18765 -c 4096 -np 1 --alias Qwen2.5-VL-3B-Instruct-Q4_K_M --no-webui
# 另一个终端
mkdir -p tmp
node packages/pi-audit-harness/scripts/paired.mjs > tmp/paired-new.json
~~~

运行时构建、协议测试见 [适配器说明](../adapters/huawei-agentarts/README.md)。完整提交要求与阻塞项见 [交卷清单](competition/submissions/初赛录屏分镜与交卷清单.md)。

## 外部数据补充验证

2026-12-13 已用 [Amazon ESCI 商品数据](eval_reports/esci-fields.md) 独立检查标题与卖点。473 个候选商品中 10 个出现比例差异。该组用于发现字段解析与变体问题，无独立合规裁决，单独统计。
