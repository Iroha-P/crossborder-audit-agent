# Huawei Cloud AgentArts 薄适配

适配器在容器内监听 `0.0.0.0:8080`。`GET /ping` 返回 AgentArts 就绪状态 `Healthy`，`POST /invocations` 将冻结契约的 `AuditRequest` 交给 `runPiAuditHarness`，并返回 `AuditResponse`。构建目标为 Linux ARM64。[AgentArts HTTP 入站协议](https://support.huaweicloud.com/highcode-agentarts/agentarts_10_070.html)

从仓库根目录构建并做本地容器冒烟：

```sh
docker buildx build --platform linux/arm64 --load \
  -f adapters/huawei-agentarts/Dockerfile.agentarts-arm64 \
  -t crossborder-agentarts:local .
docker run --rm -p 127.0.0.1:8080:8080 crossborder-agentarts:local
adapters/huawei-agentarts/smoke_test_invocations.sh http://127.0.0.1:8080
```

脚本使用 CASE-001 的 v2.0 请求，检查平台健康状态、响应必填字段、案件与版本对应关系、`REJECT` 判定和规则结果。第二个终端可执行脚本。常规 Demo 路由由阶段 3 的内核服务在 8000 端口提供。

适配器按冻结契约校验请求，限制请求体 1 MiB、每份材料 100 页并拒绝重复文件 ID。镜像使用 npm ci，包含本地规则和合成样本。单独运行时未连接视觉服务会在轨迹中标记 sidecar。该模式适合验证协议和回归。单签上传为本地工作台单独提供的能力。

部署时先确认区域、用量、认证和私有 SWR 镜像摘要。按需配置 VISION_WORKER_URL。未明确授权前保持无模型密钥。平台知识库命中测试与运行时调试分别取证。运行时读取本地规则，接入云端检索还需另行实现和验证。
