# TASK-C02: Next.js 三栏式 `pi` Harness 多模态取证工作台与回归评测大盘

- **Owner**: 队员 C
- **Target Directory**: `apps/web/`
- **Required Context Files**: `AGENTS.md`, `contracts/audit_schema.json`, `contracts/eval_schema.json`, `contracts/mocks/audit_samples.json`, `apps/web/src/app/page.tsx`

## 1. 任务目标
基于 `apps/web/` 已有的可运行三栏骨架，打磨面向简历作品集展示与现场答辩的高质感可视化工作台（完全厂商中立，突出 **`pi` Agent Loop × Isolated Case Sandbox × Kernel Guardrail Hooks**）：

1. **左栏（申报单 + 真实合成图片/证书画布 + 主动变焦预览）**：
   - 支持渲染 `datasets/samples/` 下的真实合成商品吊牌、水洗标、眩光机身铭牌与检测报告图片（不存在时优雅回退高仿真虚拟标签卡片）；
   - 点击右栏任意 `EvidenceAnchor` 胶囊时，自动切换材料 Tab 并以平滑呼吸灯动画高亮 `[x1, y1, x2, y2]` 坐标框 + 局部放大镜（Zoom Loupe）浮层。
2. **中栏（`pi` Harness Loop & Hook 拦截轨迹时间轴）**：
   - 用区分鲜明的视觉徽章展示 6 类 Harness 原生动作：`RULE_GREP`（法规懒加载）、`OCR_SCAN`、`VISUAL_CROP_ZOOM`（2.5x 局部去眩光放大）、`SANDBOX_CHECK`、`COMPACTION_HOOK`（显示折叠节省的视觉 Tokens 数）、`STOP_GATE_HOOK`（突出零幻觉门禁校验通过或 `VETO_RETRY` 纠偏记录）。
3. **右栏 & Tab 2（三态裁决 + 版本回归评测 & SOP 自进化面板）**：
   - 清晰展示 `PASS / REJECT / UNCERTAIN` 三态横幅、整改建议及 `v1.0 -> v2.0` 16 样本零退化回归评测大盘。

## 2. 验收标准
- `cd apps/web && npm run build` 零报错通过编译；`MOCK` 与 `LIVE`（对接 `http://localhost:8000` 的 `pi-audit-harness`）一键无缝切换。
