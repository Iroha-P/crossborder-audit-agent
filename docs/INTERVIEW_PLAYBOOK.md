# INTERVIEW_PLAYBOOK.md — Vibe Coding 后必背的 5 大核心代码机制（防穿帮手册）

本手册将本仓库（`packages/pi-audit-harness`）的代码实现直接映射为大厂 AI Agent 面试高频深挖题。代码由 AI 辅助生成后，面试前只需对着这 5 个文件把逻辑串通即可对答如流。

---

## 1. 为什么不用 LangGraph，而基于 `pi` + 沙箱构建 Harness？
- **对应文件**：`packages/pi-audit-harness/src/harness.ts` & `src/sandbox.ts`
- **标准回答口径**：
  - 我之前在 `GradLoop` 和 `CareerPilot` 里深入用过 LangGraph（11 节点有界路由 + `interrupt` 恢复）。我发现固定 DAG 图的最大瓶颈是**由工程师预先写死状态跳转**，面对跨境合规 60+ 条动态法规和非标版式图片时，固定节点图要么漏审细节，要么每加一类规则就要改图结构。
  - 因此在这个项目里我转向了 **`pi` 极简事件循环 + 隔离案件文件沙箱**：把每个案件挂载为只读 `evidence/`、按需检索的 `rules/` 和可写 `scratch/`。系统上下文只放 400 tokens 的 `rules/INDEX.md`，Agent 自主 `grep` 法规、按需对模糊区域执行 2.5 倍局部裁切去眩光重检（`inspect_visual_region`），完全对齐现代推理模型在强化学习阶段的“读文件-跑工具-看反馈-自修正”训练分布。

## 2. 确定性护栏：`StopGateHook` 是怎么在架构层消灭无证据幻觉的？
- **对应文件**：`packages/pi-audit-harness/src/hooks/stopGateHook.ts`
- **标准回答口径**：
  - 光在 System Prompt 写“必须附带坐标框、看不清必须判 UNCERTAIN”只是概率性软约束。
  - 我在 `pi` 循环的结案生命周期挂载了进程内 `StopGateHook`：在 Agent 输出最终结论前，纯代码强校验三件事：① 每条规则是否有非空的归一化 `[x1, y1, x2, y2]` 坐标框；② 纤维百分比算术加和是否自洽；③ 对应材料 `clarity_score < 0.65` 时模型是否违规输出了 `PASS`。任一不满足，Hook 直接 **Veto（一票否决）结案**，将具体错误作为下一轮反馈注回 Agent Loop 逼它重查或改判 `UNCERTAIN`。

## 3. 多轮切图为什么没把上下文和预算撑爆？（`MultimodalCompactionHook`）
- **对应文件**：`packages/pi-audit-harness/src/hooks/multimodalCompaction.ts`
- **标准回答口径**：
  - 主动视觉变焦（`inspect_visual_region`）每裁切一张高清图就会往历史消息塞入上千视觉 Tokens。
  - 我定制了 `MultimodalCompactionHook`：在 `after_tool_result` 阶段，只要某张历史切图已经完成文字与清晰度核验，立即把历史轮次中的原始 Base64 图像替换为一行结构化 XML 凭证 `<VerifiedVisualDigest file_id="..." bbox="..." clarity="..." quote="..."/>`，仅保留当前活跃轮次的图像，单案多轮视觉探查节省 60% 以上视觉上下文开销。

## 4. 像素级坐标框（BBox）怎么保证精准不乱飘？
- **对应文件**：`services/vision-worker/app/main.py`
- **标准回答口径**：
  - 不能让多模态大模型直接凭空口算全图归一化坐标（回归数值容易漂移）。我们做的是**“检测器定空间锚点，大模型做语义推理”**：先由 `vision-worker` 的 OCR 版面检测扫出带编号的真实文本块（`Block #1..#N` 及其精确像素矩形），`pi` 智能体在语义比对后直接引用对应的 `Block ID`（或基于该框向外扩边 `crop` 复核），从而保证前端渲染的证据高亮框 100% 严丝合缝。

## 5. 人工反馈自进化怎么防止“越改越蠢”？（`SopEvolutionGateHook`）
- **对应文件**：`packages/pi-audit-harness/src/hooks/sopEvolutionGateHook.ts`
- **标准回答口径**：
  - 一线审核员的反馈批注可能带有噪声（例如违背 FTC 上位法要求放水）。
  - 我们设计了两道关卡：第一关先在子任务里 `grep` 权威法规核验批注合法性，直接驳回违规批注；第二关在写入 `rules/` Markdown 前先对原文件做内存/沙箱快照，改完立刻自动触发黄金测试集回归评测——**只要 `regression_count > 0`（哪怕把 1 个原本判对的历史案例改错了），Hook 立即原子回滚原文件**，只有零退化才允许合入新规则版本。
