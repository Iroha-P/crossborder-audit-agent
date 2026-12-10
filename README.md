# CrossBorder-Audit-Harness (智审跨境)

**基于开源 `pi` 架构深度改造的跨境电商多模态合规取证与自进化 Agent Harness**  
*Domain-Specialized Multimodal Agent Harness · Isolated Case Sandbox · Active Visual Zooming · Kernel Guardrail Hooks*

---

## 1. 为什么采用 `pi` + 沙箱 Harness，而非传统 LangGraph / Workflow？

传统预定义有向图（如 LangGraph 固定 DAG）由工程师硬编码死板的节点跳转，无法应对跨境电商 **60+ 条高频变动法规、非标版式多页证书以及局部眩光/微距水洗标的自主复核**。

本项目将现代 Coding Agent（`pi` / Claude Code）的 **Harness Engineering** 范式跨界迁移至多模态风控审核领域，构建了零云厂商锁定的核心运行时（`packages/pi-audit-harness`）：

1. **案件即文件沙箱（Case-as-Filesystem & Lazy Rule Grep）**：
   每个待审案件挂载为隔离沙箱（只读 `evidence/` 原图与 OCR 候选框索引、按需检索的 `rules/` 法规目录树、可写 `scratch/` 临时切图区）。系统提示词仅常驻百行级 `rules/INDEX.md`，Agent 通过 `grep_rules` 与 `read_sandbox_file` 懒加载条款，零代码泛化至 60+ 条法规。
2. **多模态主动变焦循环（Active Visual Crop-and-Zoom Loop）**：
   突破单图一次性 VLM 推理瓶颈：初扫发现水洗标字号过小或机身铭牌局部眩光时，Agent 自主调用 `inspect_visual_region` 对疑似坐标裁切放大与去眩光增强；看清则取证定案，确认像素过曝丢失则审慎输出 `UNCERTAIN`。
3. **三大进程内确定性生命周期钩子（Kernel Extension Hooks）**：
   - **`StopGateHook`（无证据一票否决）**：在结案前强制核查每条结论的 `EvidenceAnchor(page, bbox, quote)`、清晰度阈值与混纺算术自洽性；不合规直接阻断结案（Veto Stop）并将校验错误注回下一轮 Loop。
   - **`MultimodalCompactionHook`（视觉上下文折叠压缩）**：多轮高清裁切取证后，自动将历史消息中的重型 Base64 图像块折叠为轻量 `<VerifiedVisualDigest>` 文本凭证，多轮探查 Token 开销降低 60%+。
   - **`SopEvolutionGateHook`（抗噪反馈自进化与原子回滚）**：接收审核员批注时，先对照上位法规甄别错误放水建议；修改规则 SOP 后自动触发回归评测集，一旦 `regression_count > 0` 立即在沙箱内原子回滚补丁。

---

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
├── adapters/huawei-agentarts/       # 【可选比赛薄适配层】零侵入包装 /invocations 与 /ping 挂载至华为云 Runtime
└── docs/                            # MASTER_PLAN.md、面试通关手册 INTERVIEW_PLAYBOOK.md 与团队工单 tasks/
```

---

## 3. 本地快速启动

```bash
# 1. 启动视觉与沙箱计算微服务 (Port 8001)
cd services/vision-worker
pip install -r requirements.txt
uvicorn app.main:app --port 8001 --reload

# 2. 启动核心 pi-audit-harness 运行时服务 (Port 8000, 支持任意 OpenAI 兼容多模态/推理模型)
cd packages/pi-audit-harness
npm install
npm run dev

# 3. 启动 Next.js 三栏审核工作台 (Port 3000, 默认内置 Mock 模式可免后端直接预览)
cd apps/web
npm install
npm run dev
```
