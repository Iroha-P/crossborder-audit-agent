# Codex 多账号并行冲刺总计划（12.10 — 12.15 交出可提交 Demo · 后期无缝升级简历满血版）

> **目标原则**：先在 **12 月 15 日 18:00 前**用你的 **2 个 Codex Plus + DeepSeek 4.1 Flash (3500 积分)** 三线并行，零冲突跑出一个**架构纯正（`pi` + 隔离案件沙箱 + 三大 Kernel Hooks）、画面惊艳、可端到端真实运行且通过华为赛题二初赛验收的 Demo**；12 月 16 日后再基于同一套代码平滑升级 60 条规则泛化与消融实验写进简历。

---

## 一、算力分配与零冲突并行拓扑（Git Worktree / 分支隔离）

把三个 AI 编程会话彻底按**物理目录 + 独立 Git 分支**隔离，保证三路同时跑完全不打架、零合并冲突：

| 账号 / 模型 | 独立分支 | 专属修改目录（严禁越界） | 交付的核心模块 | 对应提示词文件 |
| :--- | :--- | :--- | :--- | :--- |
| **Codex Plus #1** | `feat/pi-harness` | `packages/pi-audit-harness/` | TypeScript `pi` 真实 LLM Tool-Loop、隔离沙箱、`StopGateHook` / `MultimodalCompactionHook` / `SopEvolutionGateHook` 与 16 样本回归评测接口 | `01_PROMPT_CODEX_PLUS_1_PI_HARNESS.md` |
| **Codex Plus #2** | `feat/vision-worker` | `services/vision-worker/`<br>`adapters/huawei-agentarts/` | Python 真实图像清晰度/眩光检测、2.5x 局部高分裁切去眩光（`inspect_visual_region`）、OCR 候选框扫描、混纺/电压/CPC 校验算子与华为 `/invocations` 兼容测试 | `02_PROMPT_CODEX_PLUS_2_VISION_WORKER.md` |
| **DeepSeek 4.1 Flash (3500 积分)** | `feat/data-and-web` | `datasets/`<br>`apps/web/` | ① 一键生成 16 组高仿真多模态跨境商品图/水洗标/反光铭牌/证书（带精确像素 BBox）；② Next.js 三栏取证工作台打磨（真实图+BBox 呼吸灯+局部放大镜+回归大盘） | `03_PROMPT_DEEPSEEK_FLASH_DATA_AND_WEB.md` |
| **合流验收（任一 Codex Plus）** | `main` | 全仓联调与测试 | 合并 3 条分支，端到端跑通 `vision-worker:8001` ↔ `pi-audit-harness:8000` ↔ `web:3000`，跑出 16 样本 `v1 -> v2` 零退化数据供填表录屏 | `04_PROMPT_FINAL_INTEGRATION_AND_DEMO.md` |

---

## 二、一键开 3 个并行工作区命令（推荐 Git Worktree，三路同时开跑互不干扰）

在终端运行下面 3 行，就能在同级建出 3 个独立工作目录，分别拖进 3 个 Codex 窗口同时执行：

```bash
cd /Users/iroha-p/Documents/ChatGPT/Project/crossborder-audit-agent
git worktree add ../wt-pi-harness -b feat/pi-harness
git worktree add ../wt-vision-worker -b feat/vision-worker
git worktree add ../wt-data-web -b feat/data-and-web
```

---

## 三、12.10 — 12.15 每日交付里程碑（保底交出高分初赛 Demo）

- **12.10 今晚 — 12.11 白天（三线并行出代码）**：
  - 同时启动 `01`、`02`、`03` 三个提示词。利用 DeepSeek 4.1 Flash 的高吞吐先把 16 组合成多模态图片 + Next.js 工作台跑起来；两个 Codex Plus 同步把后端 `pi` Harness 和 `vision-worker` 跑通单测。
- **12.12（全栈合流联调）**：
  - 合并 3 条分支回 `main`，跑 `04_PROMPT_FINAL_INTEGRATION_AND_DEMO.md` 完成端到端联调（重点测通 `CASE-001` v1/v2 策略切换、`CASE-002` 主动变焦去眩光后判 `UNCERTAIN`、`CASE-003` 合规 `PASS`、以及 16 样本 `v1→v2` 回归评测报告）。
- **12.13（华为云外挂适配 + 填表）**：
  - 按 `adapters/huawei-agentarts/README.md` 把 `rules/` 传一份到 AgentArts 知识库、用 `deploy/start_tunnel.sh 8000` 连上 AgentArts 控制台或托管运行时，截 4 张后台图填入 `docs/competition/submissions/初赛作品信息收集表_填写底稿.md` 对应的官方 Word 模板中（别忘了插 1 张 ~2MB 团队合照）。
- **12.14 — 12.15 中午（录屏交卷）**：
  - 录制 4 分钟高清 Demo 视频（AgentArts 平台实录 + 三栏工作台 BBox 定位 & 回归大盘实演），12 月 15 日 12:00 前上传华为官网。

---

## 四、后期（12.16 后）简历深水区升级路线（零重构直接叠加）

1. 将 `rules/` 扩充至 **60 条自然语言跨境法规树**，验证 `pi` 仅靠 `INDEX.md` + `grep_rules` 在未见过规则上的泛化能力；
2. 在 `vision-worker` 接入真实 `RapidOCR / PaddleOCR` + `Qwen2.5-VL` 视觉定位，在回归评测器里增加 **Spatial BBox IoU（证据框交并比）** 指标；
3. 跑通 20 条带噪声人工反馈的 `SopEvolutionGateHook` 自进化实验，输出消融对比表写入个人作品集新 Case 页与简历。
