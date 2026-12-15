# EGAgent 智审跨境 · 演示素材

[Agent 设计方案（公开版 PDF）](agent-design.pdf) · [前端设计规范](../FRONTEND_REDESIGN_SPEC.md) · [PPT 与视频制作提示词](PROMPTS.md)

[文稿公开摘编与后续架构、试点设计](BRIEF.md)

以下八行是素材索引，制作页序按完整提示词的十页方案。

**一件标称纯棉的针织衫，为什么换了规则就被驳回？** 用同一个案例串起商品预审、证据定位、版本切换和回归。以下图片可直接下载，架构图另附可编辑矢量版。

| 页 | 建议标题与讲述重点 | 插图或依据 |
| --- | --- | --- |
| 1 | 智审跨境 · 让每一次商品审核都能回到原件 | [16∶9 背景](assets/intro-bg-16x9.jpg) |
| 2 | 商家写了纯棉，运营如何提前发现风险？上架前先筛查标题与卖点，标记需要补材料的声明。 | [商品预审入口](assets/02-listings-prescreen.png) |
| 3 | 缝标写的是哪一部分？单张标签只核对可读字段，归属不清时交给人工。 | [单签核验入口](assets/03-label-ocr-check.png) · [业务说明](../BUSINESS_REVIEW.md) |
| 4 | CASE-001 的三份证据。包装宣称纯棉，缝标写棉 96%、氨纶 4%，报告第 2 页写棉 95.8%、氨纶 4.2%。 | [整案工作台](assets/01-workbench-case001-v2-p2.png) · [合成原件](../../datasets/samples/case_001/) |
| 5 | 材料不变，B001 从 v1.0 切到 v2.0，结论由通过变成驳回。展示规则、页码和原文怎样对应。 | [规则原文](../../rules/apparel/) · [版本结果](../eval_reports/regression-v1-v2.json) |
| 6 | 谁负责什么？本地工作台展示证据，内核执行规则与结案检查，视觉服务处理 OCR。云端容器使用内置规则。 | [架构 PNG](assets/architecture.png) · [可编辑 SVG](assets/architecture.svg) · [适配层](../../adapters/huawei-agentarts/) |
| 7 | 规则改错了怎么办？单独演示 CASE-004 收紧容差引发误驳，回归拦截后回滚。 | [回归界面](assets/04-regression-case004-rollback.png) |
| 8 | 哪些能力已验证？两版各跑同一批 16 个合成案例，结论各命中 16/16，正式版本对比退化 0 例。下一步用独立实拍材料做盲测。 | [验证记录](../VALIDATION.md) · [前端源码](../../apps/web/) |

## 视频和证据边界

[产品演示 · 52 秒](assets/product.mp4) ｜ [部署演示 · 69 秒](assets/deployment.mp4)。若 GitHub 无法播放，点文件页的 Download raw file 下载。两段视频与 2026 年 12 月 15 日初赛提交包中的文件一致。

- 部署片开头展示 AgentArts 运行时 Normal，约 00:27 起展示本地验证。健康状态不能证明云端业务请求已成功。知识库拍摄时为 0 B，未接入审单链路。
- 整案回归使用预标注合成材料和确定性规则。16/16 衡量固定样本的回归表现，不能外推为线上准确率或模型独立调查能力。
- [单签实验](../eval_reports/label-probe-v1.json)中，12 个合成样例的直接识别与 OCR 辅助组各命中 8 个。规则处理结果单列，不能当作模型提升。[服装候选](../eval_reports/apparel-candidates-v61.json)中 473 条记录只有 240 组不同卖点，尚无业务真值。
