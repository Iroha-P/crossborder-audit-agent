# 视觉服务与阶段 3 接口

在本目录安装 `requirements.txt` 后，运行 `python -m uvicorn app.main:app --port 8001`。`GET /health` 用于探活，`/openapi.json` 提供服务生成的接口定义。从仓库根目录构建时使用 `docker build -f services/vision-worker/Dockerfile -t crossborder-vision .`，这样镜像能将阶段 1 样本复制到与本地相同的相对路径。

| 端点 | 请求 | 阶段 3 使用方式 |
| --- | --- | --- |
| `POST /api/v1/vision/scan-blocks` | `{case_id, materials}`，沿用 `AuditRequest.materials` | `materials[].pages[].blocks[]` 提供候选框、逐块 `clarity_score` 和 `is_legible`，同一材料跨页连续编号。每份材料的 `extracted_fields` 按字段名返回 `[{value, anchor}]`。 |
| `POST /api/v1/vision/crop-region` | `{case_id, file_id, page, bbox, deglare}` | `page` 从 1 开始，`bbox` 是原图归一化框。将相对 `crop_url` 与视觉服务基址拼接即可取图。读取 `post_crop_clarity`、`is_legible` 和 `recognized_text`。 |
| `POST /api/v1/vision/check-tolerance` | `{case_id, rule_version, declaration, materials?, extractions?, rule_id?, as_of_date?}` | `extractions` 接收完整扫描响应。服务重新读取选中的本地材料，返回 `overall_verdict` 与契约形状的 `rule_results`。默认检查该类目、市场和受众的全部适用规则，可用 `rule_id` 单独核验。 |

- 材料与页级 `clarity_score` 取覆盖目标的最低实测分，因此 CASE-016 的批次号低分会体现在材料分里。停机门禁应按证据锚点对应的文字块质量判定，CASE-016 同一标签的纤维和洗护区域仍然可用。
- 关键区域低于 0.75 时，应按 SOP-00 安排裁切；低于 0.65 或 `is_legible=false` 时，按规则拒识。无法读取的候选框保留页码与坐标，`quote=""` 且 `confidence=0`，只可用于定位补件。图像评分来自像素，Demo 的文字来自已验证的 sidecar 候选块。无 sidecar 时仍可测量本地图片与裁切，文字证据为空。
- CPC 日期默认按服务当天计算。复现阶段 1 固定样本时传入 `as_of_date: "2026-12-11"`。CASE-003 只有 CPC 证书，纤维规则使用吊牌与永久标签交叉核验，CPC 规则单独验证证书和追溯批次。存在实验室成分报告时使用报告的实测字段。
- 阶段 5 的 Compose 文件仍引用旧的视觉构建上下文和 AgentArts Dockerfile 路径。联调时将视觉服务构建上下文设为仓库根目录，并用阶段 3 内核服务提供 Demo 通用路由。AgentArts 容器提供平台的 `/ping` 和 `/invocations`。
