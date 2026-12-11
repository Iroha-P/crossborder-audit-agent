# Huawei Cloud AgentArts 薄适配

适配器在容器内监听 `0.0.0.0:8080`。`GET /ping` 返回 AgentArts 就绪状态 `Healthy`，`POST /invocations` 将冻结契约的 `AuditRequest` 交给 `runPiAuditHarness`，并返回 `AuditResponse`。构建目标为 Linux ARM64。[AgentArts HTTP 入站协议](https://support.huaweicloud.com/highcode-agentarts/agentarts_10_070.html)

从仓库根目录构建并做本地容器冒烟：

```sh
docker buildx build --platform linux/arm64 --load \
  -f adapters/huawei-agentarts/Dockerfile.agentarts-arm64 \
  -t crossborder-agentarts:local .
docker run --rm -p 8080:8080 crossborder-agentarts:local
adapters/huawei-agentarts/smoke_test_invocations.sh http://127.0.0.1:8080
```

脚本使用 CASE-001 的 v2.0 请求，检查平台健康状态、响应必填字段、案件与版本对应关系、`REJECT` 判定和规则结果。第二个终端可执行脚本。常规 Demo 路由由阶段 3 的内核服务在 8000 端口提供。

部署时使用 SWR 的镜像地址，并按运行时配置传入视觉服务地址。需要接入 ModelArts MaaS 时，为内核配置兼容 OpenAI 的 `OPENAI_BASE_URL` 和 `OPENAI_API_KEY`。用于控制台知识库的规则位于 `rules/`，工具导入使用阶段 5 联调确认的 OpenAPI 文件。
