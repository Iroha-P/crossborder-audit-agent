# 智审跨境可复现验收记录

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
