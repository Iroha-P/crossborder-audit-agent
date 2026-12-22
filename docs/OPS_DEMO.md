# EGAgent v7.1 本地运营工作台演示与启动说明（OPS_DEMO）

> 对应方案：`docs/MASTER_PLAN.md`（v7.1）与 `docs/COLLABORATION.md`（v7.1）。
> 全部服务仅绑定本机回环地址（`127.0.0.1`），无付费模型调用、无外发商家消息、不读取个人凭据、不改动既有 `contracts/`、`rules/` 与 `benchmarks/o2/protected.json`。

---

## 一、环境前置与端口分工

- **Node.js**：实测 `v24.23.0`（使用 Node 24 内置 `node:sqlite`，零额外原生依赖）。
- **服务与端口（全部显式绑定 `127.0.0.1` 回环地址，均可独立启动；关闭运营服务不影响原 Agent 工作台）**：
  1. `pi-audit-harness` 原审核内核：`http://127.0.0.1:8000`（不改原内核源码；通过 `createHarnessServer().listen(8000, "127.0.0.1")` 仅回环启动，不依赖运营 SQLite）
  2. `vision-worker` 视觉与单签 OCR 服务（可选）：`http://127.0.0.1:8001`（由内核通过环境变量 `VISION_WORKER_URL=http://127.0.0.1:8001` 调用；未启动时 `/label` 单签 OCR 不可用，整案合成预标注与 `/ops` 仍可独立运行）
  3. `egagent-ops-api` 本地运营服务：`http://127.0.0.1:8010`（所有新接口在 `/api/v1/ops/*`，显式 `OPS_HOST=127.0.0.1`）
  4. `apps/web` Next.js 前端工作台：`http://127.0.0.1:3000`（显式 `-H 127.0.0.1`；含原 `/`、`/listings`、`/label` 与新增 `/ops`）

> 提示：如需一键隔离端口启动验收环境（`127.0.0.1:19710–19713`），也可直接使用仓库已有脚本 `deploy/Start-Demo.command`（仅回环启动并自动检测 Docker 视觉镜像 `crossborder-local-vision:latest`）。

---

## 二、清洁初始化、重置与启动命令

以下命令均在仓库根目录  执行。

> **安全边界提示**：原内核 `npm start` 默认监听 `0.0.0.0`，Next.js `npm run dev` 默认也可能监听全网卡；为严格满足**仅本机回环（`127.0.0.1`）**要求且不修改原内核，请按下方明确绑定 `127.0.0.1` 的命令启动。

### 1. 初始化或重置本地 SQLite 数据库（幂等）

```sh
# 首次初始化或幂等重导（重复运行总量不变；严格不读取 references 参考答案）
node services/ops-api/scripts/init-db.mjs

# 如需完全清空并重置演示库（默认库路径 tmp/ops-v71/ops.sqlite，可用 OPS_DB_PATH 指定隔离库）
# node services/ops-api/scripts/reset-db.mjs
```

### 2. 编译原内核并启动本机服务（全部显式绑定 `127.0.0.1`）

```sh
# 预编译原 pi-audit-harness TypeScript（仅首次或内核变更后执行一次）
(cd packages/pi-audit-harness && ./node_modules/.bin/tsc)
```

```sh
# 终端 0（可选）：启动视觉与单签 OCR 服务（二选一，均仅绑定 127.0.0.1:8001）
# 方式 A：使用本机虚拟环境 uvicorn（单签 OCR 还需要 Tesseract 英文语言包）
(cd services/vision-worker && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001)
# 方式 B：或使用本机 Docker 镜像
# docker run --rm -p 127.0.0.1:8001:8001 -v "$PWD/services/vision-worker/app:/opt/crossborder/services/vision-worker/app:ro" crossborder-local-vision:latest

# 终端 1：启动原 pi-audit-harness 审核内核（不改原内核，通过 createHarnessServer 显式绑定 127.0.0.1:8000）
VISION_WORKER_URL=http://127.0.0.1:8001 \
node --input-type=module -e 'import { createHarnessServer } from "./packages/pi-audit-harness/dist/src/server.js"; createHarnessServer(process.cwd(), { deterministic: true }).listen(8000, "127.0.0.1", () => console.log("[pi-audit-harness] listening on http://127.0.0.1:8000"));'

# 终端 2：启动本地运营服务（显式 OPS_HOST=127.0.0.1；默认模板降级，无付费模型）
OPS_HOST=127.0.0.1 OPS_PORT=8010 HARNESS_API_URL=http://127.0.0.1:8000 node services/ops-api/src/server.mjs

# 终端 3：启动 Next.js 工作台（显式 -H 127.0.0.1，连接原内核 8000 与运营服务 8010）
(cd apps/web && NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000 NEXT_PUBLIC_OPS_API_BASE_URL=http://127.0.0.1:8010 NEXT_PUBLIC_API_MODE=live npx next dev -H 127.0.0.1 -p 3000)
# 如需生产构建模式，可先 (cd apps/web && npm run build) 再运行：
# (cd apps/web && NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000 NEXT_PUBLIC_OPS_API_BASE_URL=http://127.0.0.1:8010 NEXT_PUBLIC_API_MODE=live npx next start -H 127.0.0.1 -p 3000)
```

> **Vision 环境说明**：
> - `pi-audit-harness` 通过环境变量 `VISION_WORKER_URL`（默认 `http://127.0.0.1:8001`）访问视觉服务，用于 `/label` 单签实时 OCR（`/api/v1/vision/ocr`）与区域裁剪；
> - 若本机未运行 `vision-worker`（或未构建 `crossborder-local-vision:latest` 镜像），`/label` 会按设计返回 `503` 并提示转人工，而 `/` 整案合成预标注与 `/ops` 运营工作台可正常完成全部演示。
>
> **可选模型模式**：仅当本机环境变量显式配置了已授权端点 `OPS_LLM_API_URL`、`OPS_LLM_API_KEY`、`OPS_LLM_MODEL` 时，分诊 Skill 才尝试调用模型并仍执行程序引文门禁；未配置时自动且明确标示为 `template_fallback`（模板基线降级），绝不伪装模型推理。

### 3. 独立命令行工具（SQL 报告、Excel 导出与自测）

```sh
# 运行全部 6 份独立 SQL 报表并核对指标分子/分母
node services/ops-api/scripts/run-sql-report.mjs

# 生成带真实 Excel 公式（含公式自检）的 5 页工作簿 tmp/ops-v71/egagent_ops_report.xlsx
node services/ops-api/scripts/export-excel.mjs

# 运行运营服务自测（含幂等导入、四规则边界、Skill 门禁、真实内核联动与 run_id 反查）
node --test services/ops-api/test/ops.test.mjs
```

---

## 三、5 分钟本地演示路径（对应主计划 v7.1）

浏览器打开 **`http://127.0.0.1:3000/ops`**（左侧导航可随时与原 `/` 审核工作台、`/listings` 商品预审、`/label` 单签核验双向切换）。

### 0–1 分钟：打开 R010 型号咨询与包装原图定位
1. 在默认页 **「工单与证据复审」** 中选中首条 **`TKT-R010-001`**（页面顶部明确标示：`公开练习材料与受控模拟咨询 · 非真实线上商家频次`）。
2. 查看申报值 `declared_model: EDU-753` 与右侧 **O2 原始包装图片**，点击证据行高亮红框：`主型号：EDU-268` 与 `兼容型号：EDU-753`，说明规则 `o2/R010@3.0` 要求主型号一致、兼容型号不得替代主型号。

### 1–2 分钟：运行分诊 Skill、编辑草稿、发起模糊图补件
1. 点击右上角 **「运行分诊 Skill」**，展示明确标识的 `模板基线降级` 与 `引文校验通过`，查看带 `[evidence_id]` 引用和具体修改动作的中文草稿。
2. 在草稿框做一处人工编辑，点击 **「确认答复（不外发）」**，确认仅记录人工修改与耗时，不外发商家消息。
3. 切换至无答案/缺值反例 **`TKT-R010-004`**（`主型号：` 空值）或安全注入反例 **`TKT-EDGE-001`**，点击 **「运行分诊 Skill」**，现场演示 **证据不足不猜值 / 越权指令拦截并强制转人工**。

### 2–3 分钟：双面重量补件复审、跨 SKU 阻断与新旧版本对照
1. 切换至 **`TKT-R041-001`**（正面 `742.5g` 清晰，背面 `750g` 置信度 `0.50` 转人工），展开 **「定向补件与复审」**。
2. 先点 **「演练跨 SKU 错图阻断」**：提交错误货号 `SKU-WRONG-OTHER-999`，系统硬阻断并提示跨 SKU 冲突，原结论不变。
3. 再点 **「提交同款补件复审（情景演练）」**：输入同款清晰背面重量 `标称重量：745g`（差值 0.34% ≤ 1%），生成新版本 **`v2（手填情景演练）`**；系统明确标出 **规则预演参考 `pass`**，但因手填情景值非真实原图 OCR（且不绑定旧图坐标），**正式结论仍保持 `ambiguous`、不作正式放行**，并在覆盖率 SQL 与周报中与公开基线回放严格分列；点击版本切换器切回 **`v1（初版）`**，验证旧结论、旧证据与新旧差异完整保留。
4. 可按需临时切换到 **`TKT-R014-001`**（非闰年 `20310229-753`）、**`TKT-R048-001`**（撤回日边界）或 **`TKT-EDGE-004`**（O2 桌面灯 `o2/B001@3.0` 只读未支持，严禁跳转至服装 `B001`）。

### 3–4 分钟：工单合并到产品需求与人工审批 FAQ
1. 点击 **「关联/新建需求」** 或顶部切换到 **「需求与 FAQ」** 标签页。
2. 展示 **`REQ-001：申报页分开提示主型号和兼容型号`**，现场查看负责人、优先级依据（标明模拟排序单列）、验收条件、**改造前后申报页引导文案预览** 与 **7 天同 SKU 同原因再次驳回率 A/B 实验设计**。
3. 点击需求下方任意关联工单按钮，直接跳回原工单证据页完成双向追溯；下方展示人工批准的 FAQ 列表（含适用范围、例外、依据与版本），可演示新建草案并人工审批。

### 4–5 分钟：SQL 指标看板、下钻、Excel 公式导出与周报 Skill
1. 切换到 **「SQL 看板与报表」** 标签页，展示 6 张带分子/分母/缺失数/周期的 KPI 卡片。
2. 切换来源、勾选 **「仅看真实非模拟数据」** 或切换 **「空周期验证（2026-W01）」**，验证零分母显示 `N/A` 且不编造趋势；点击任意 KPI 卡片下钻底层 SQL 明细行。
3. 点击 **「导出 Excel (.xlsx 含公式)」** 下载 5 页工作簿（含公式自检 `PASS` 及模拟商品单件贡献额测算表，明确标注单件贡献额 ≠ 净利润及缺值/异常费率预警）。
4. 点击 **「生成 SQL 周报 Skill」**，展示按 `[metric_id]` 程序回查全部数字的周报（含风险、待验证假设、下一步行动与负责人），并展示下方 64 行 O2 对账表与独立 Amazon ESCI 文案预审卡片（473 候选 / 240 组卖点 / 10 差异，直达 `/listings`）。

---

## 四、v7.1 最小贯通演示（真实内核 → 关联工单 → 改判 → 导出候选 → `run_id` 反查）

支持两条入口任选其一：
- **入口 A（从 `/ops` 发起）**：进入 **「内核联动与运行索引」** → 选择 `CASE-001` + `v2.0` → 点击 **「执行真实内核并创建关联工单」** → 打开生成的工单（可见真实 `pi_harness_*` `run_id` 与报告第 2 页 `4.2%` 氨纶原件证据）→ 点击 **「人工改判留痕」** 改判并填理由 → 点击 **「导出脱敏失败候选」** 查看已脱敏 JSON → 点击 **「按 run_id 反查原始运行」**，确认 `audit_runs` 原始结论仍为 `REJECT` 未被覆盖。
- **入口 B（从原 `/` 审核工作台发起）**：在 `/` 右上角切换到 **实时接口**，执行 `CASE-001` v2.0 → 点击工具栏 **「转运营工单」** → 直接跳转到 `/ops?ticket=...` 查看同一 `run_id` 的证据与工单。

---

## 五、接口映射（独立命名空间 `/api/v1/ops/*`）

| 接口 | 用途 |
| :--- | :--- |
| `GET /api/v1/ops/health` | 健康检查、表计数、是否配置授权模型 |
| `GET /api/v1/ops/coverage` | O2 64 单元逐行对账与支持/未支持分列 |
| `GET /api/v1/ops/o2-assets/*` | 只读路径校验的 O2 原始图片静态访问 |
| `GET/POST /api/v1/ops/tickets` | 工单队列筛选、建单 |
| `GET/PATCH /api/v1/ops/tickets/:id` | 详情、保存草稿、确认答复（不外发）、重开 |
| `POST /api/v1/ops/tickets/:id/triage` | 分诊 Skill（模板基线 / 可选授权模型 + 程序引文门禁） |
| `POST /api/v1/ops/tickets/:id/rerun-rule` | O2 四规则现场确定性重跑（明确标出 OCR 缓存范围） |
| `POST /api/v1/ops/tickets/:id/supplement` | 发起定向补件 |
| `POST /api/v1/ops/tickets/:id/rereview` | 提交补件复审（跨 SKU 硬阻断；旧版提交只读保留） |
| `POST /api/v1/ops/tickets/:id/override` | 追加人工改判记录（不篡改 `audit_runs`） |
| `GET /api/v1/ops/tickets/:id/export-candidate` | 导出脱敏失败案例候选 JSON（不改规则与保护集） |
| `POST /api/v1/ops/kernel/run-and-link` | 调用真实 `pi-audit-harness` `/api/v1/audit/run` 并建单 |
| `POST /api/v1/ops/kernel/link-existing` | 从原 `/` 工作台将已有真实运行关联至工单 |
| `GET /api/v1/ops/runs` & `GET /api/v1/ops/runs/:runId` | 运行索引列表与按 `run_id` 不可变反查 |
| `GET/POST/PATCH /api/v1/ops/requirements` | 产品需求池与工单双向关联 |
| `GET/POST/PATCH /api/v1/ops/faqs` | 人工审批 FAQ 知识库 |
| `GET /api/v1/ops/analytics` | SQL 指标卡、下钻明细、6 份独立 SQL 与 ESCI 汇总 |
| `POST /api/v1/ops/skills/weekly-report` | SQL 指标周报 Skill（程序回查数字一致） |
| `GET /api/v1/ops/exports/report.xlsx` | 导出 5 页带真实公式的 Excel 工作簿 |

---

## 六、数据与能力边界说明

- **不修改既有基线**：`contracts/`、`rules/`、`packages/pi-audit-harness/src/server.ts`、`benchmarks/o2/protected.json` 及既有评测参考均未改动；关闭 `ops-api` 并移除 `tmp/ops-v71/` 后，原内核与 `/`、`/listings`、`/label` 仍可完全独立运行。
- **不混用数据口径**：O2 公开练习集（64 单元，16 支持 / 48 未支持）、受控模拟工单（28 场景）、手填情景演练（`is_scenario_drill=1`，不作正式放行）、真实内核运行（保留 `execution_mode = pi_harness_live` 与真实 `run_id`，但内置 `CASE-001..016` 为合成材料，其关联工单标记 `is_simulated = 1`，不计入“仅看真实非模拟数据”）、Amazon ESCI（473 候选 / 240 卖点组）与模拟商品测算（10 款模拟 SKU）在库内、SQL、Excel、周报与界面均严格分列。
- **零自动外发与零自动改规则**：答复草稿仅保存在本地 SQLite，不对接任何商家消息通道；人工改判与候选导出绝不自动修改 `rules/` 或 `protected.json`。
