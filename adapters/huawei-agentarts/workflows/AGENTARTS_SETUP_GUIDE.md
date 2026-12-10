# 华为云 AgentArts（智果）控制台配置与录屏拿分指南（队长专用）

为了在 **12 月 15 日 18:00** 初赛评审中拿到最高分（创新性 60% + 应用价值 40%），评委在看你的 **Demo 视频** 和 **《作品信息收集表》** 时，最关注你是否**深度原生使用了 AgentArts 的核心特性**。请按以下 5 步在控制台完成搭建：

---

## Step 1：创建企业级知识库（RAG）
1. 登录华为云控制台 -> 进入 **智果（AgentArts）智能体平台** -> **知识库管理**。
2. 新建知识库 `CrossBorder_Compliance_KB`。
3. 上传本仓库 `agentarts/knowledge_base/crossborder_rules_v1_and_v2.md`。
4. 分段策略选择 **按 Markdown 标题 / 自定义标识符 `---` 分段**，开启 **Rerank 精排**，在“命中测试”里输入 `100% Cotton 含 4% 氨纶 v2.0 怎么判`，截图保存检索命中画面（写进初赛文档！）。

## Step 2：挂载远端自定义插件 / MCP 服务
1. 等队员 B 完成 `TASK-B01` 并执行 `bash deploy/start_tunnel.sh 8000` 后，拿到公网 HTTPS 地址（如 `https://xxxx.trycloudflare.com`，Day 3 换成华为云 ECS 域名）。
2. 在 AgentArts -> **资产/插件管理** -> **新建自定义插件（基于 OpenAPI 导入）**。
3. 将 `contracts/openapi.yaml` 中的 `servers[0].url` 替换为上述 HTTPS 地址后导入，测试 `extractMultimodalMaterials` 与 `verifyCrossMaterialConsistency` 连通性并发布插件。
4. *（加分项）* 若团队同时启用了 `FastMCP` 的 `/mcp` 端点，可在 AgentArts **MCP 服务管理** 中同步注册该远程 MCP Server，在初赛文档中同时展示 OpenAPI 插件与标准 MCP 协议支持！

## Step 3：编排多智能体协同应用（Multi-Agent + Workflow）
1. 在 AgentArts 新建 **多智能体应用**：命名为 `智审跨境-多模态商品合规审核官`。
2. 基座模型选择华为云 MaaS 提供的旗舰推理模型（可用赛事代金券调用）。
3. 创建 3 个子智能体：`RuleDecomposerAgent`、`MaterialVerifierAgent`、`EvidenceArbitratorAgent`，分别粘贴 `agentarts/prompts/multi_agent_prompts.md` 中的提示词，并分别绑定知识库与插件。
4. 在中央控制器粘贴调度指令，开启 **调用链追踪（Tracing）**。

## Step 4：一键发布为标准 API 对接前端工作台
1. 在 AgentArts 右上角点击 **发布 -> API 开放**，生成运行时 `Endpoint URL` 与 `API Key`（或华为云 IAM Token 配置）。
2. 将 `AGENTARTS_API_URL` 与 `AGENTARTS_API_KEY` 填入后端 `services/mcp-server/.env`，此时前端工作台切换到 `LIVE` 模式即可实时驱动华为云上的多智能体！

## Step 5：初赛 Demo 视频必录的 4 个黄金镜头（建议总长 3.5–4.5 分钟）
1. **镜头 1（痛点与架构，30s）**：展示跨境卖家因“吊牌与水洗标不符、机身铭牌反光漏审”遭海关扣货痛点 + AgentArts 云脑与 MCP 协同架构图。
2. **镜头 2（华为云 AgentArts 平台原生构建实录，90s · 硬性评分项！）**：直接录屏展示 AgentArts 控制台里的 **多智能体编排画布**、**合规知识库检索测试**、**MCP/插件工具绑定** 以及一次在线调试的 **Tracing 调用链耗时明细**。
3. **镜头 3（三栏可视化工作台交互实演，90s）**：
   - 点选 `CASE-001`（纯棉开衫暗含 4% 氨纶）-> 实时流转输出 `REJECT` -> 点击证据标签，右侧自动高亮吊牌与水洗标冲突位置坐标框！
   - 点选 `CASE-002`（直发器机身铭牌眩光反光）-> 展示系统不盲目猜对错，精准输出 `UNCERTAIN` 并框出反光区域要求补拍。
4. **镜头 4（规则 v1.0 -> v2.0 升级零退化回归评测，40s · 工程深度杀手锏！）**：打开工作台的「版本回归评测大盘」，一键对比 `v1.0` 与 `v2.0` 在 16 个测试集上的表现：新规生效、准确率从 81.3% 提升至 93.8%，且 **历史合规样本退化数为 0（Zero Regression）**！
