# Huawei Cloud AgentArts Thin Competition Adapter (`adapters/huawei-agentarts/`)

> **Architectural Boundary**:
> Our core project (`packages/pi-audit-harness/`, `rules/`, `contracts/`, `apps/web/`) is **100% vendor-neutral** and built around the open-source **`pi` + Case Sandbox + Kernel Hooks** paradigm for maximum engineering rigor and resume value.
>
> This folder is the **only** place containing Huawei ICT Competition (Innovation Track - Problem 2) glue code so we can mount our `pi` Harness onto Huawei Cloud AgentArts with **zero pollution** of the core repository.

---

## How `pi-audit-harness` Mounts onto Huawei Cloud AgentArts

1. **Managed Runtime Container Protocol (`/invocations` & `/ping`)**:
   - Huawei Cloud AgentArts Managed Runtime (`托管与运行智能体 -> 运行时`) accepts any custom `linux/arm64` Docker container exposing `POST /invocations` and `GET /ping`.
   - `packages/pi-audit-harness/src/server.ts` already aliases `/invocations` -> `runPiAuditHarness()` and `/ping` -> health check!
   - Build & push to Huawei SWR for competition demo:
     ```bash
     docker buildx build --platform linux/arm64 -f adapters/huawei-agentarts/Dockerfile.agentarts -t swr.cn-north-4.myhuaweicloud.com/<org>/pi-audit-harness:v1 .
     ```
2. **Huawei Cloud MaaS LLM Provider**:
   - Point `OPENAI_BASE_URL` and `OPENAI_API_KEY` in `.env` to Huawei Cloud ModelArts Studio (MaaS) OpenAI-compatible endpoint (e.g. `DeepSeek-V3` / `Qwen2.5-VL`) using the competition voucher.
3. **Preliminary Round (`12.15 18:00`) 5 Scoring Checkboxes**:
   - Upload `rules/` Markdown files into an AgentArts Enterprise Knowledge Base (Rerank enabled) and import `contracts/openapi.yaml` as an MCP/OpenAPI tool to capture the required AgentArts console screenshots (`知识接入`, `工具编排`, `智能体托管/编排`, `效果评估`) for `docs/competition/submissions/初赛作品信息收集表_填写底稿.md`.
