# AGENTS.md — CrossBorder-Audit-Harness Engineering Constitution (Pure `pi` + Sandbox Edition)

> **READ THIS FIRST (For ChatGPT / Codex / Cursor / Coding Agents):**
> This repository implements **CrossBorder-Audit-Harness**, a vendor-neutral, domain-specialized **Multimodal Compliance Audit Agent Harness** built on the **`pi` (`@earendil-works/pi` / minimal event-driven Agent Loop + Sandbox + Extension Hooks)** architecture.
>
> **Core Architectural Philosophy (Resume-First, Zero Vendor Lock-In):**
> 1. **No rigid LangGraph DAGs or cloud-vendor lock-in inside the core engine.** Core reasoning lives in `packages/pi-audit-harness/` (TypeScript) operating over isolated per-case filesystem sandboxes (`CaseSandbox`) and a lazy-loaded compliance rule filesystem (`rules/`).
> 2. **External competition/cloud runtimes (e.g., Huawei Cloud AgentArts) live strictly in `adapters/`** as thin protocol translators (`/invocations`, `/ping`, OpenAPI export) and MUST NEVER pollute `contracts/`, `packages/pi-audit-harness/`, or `apps/web/`.

---

## 1. Monorepo Architecture & Directory Ownership

| Path | Owner | Responsibility & Boundary |
| :--- | :--- | :--- |
| `contracts/` | **Captain Only** | **FROZEN SINGLE SOURCE OF TRUTH.** Vendor-neutral JSON Schemas (`audit_schema.json`, `eval_schema.json`) and canonical mock traces (`mocks/audit_samples.json`). Do NOT modify field names in feature PRs. |
| `rules/` | **Captain** | File-tree compliance knowledge base (`INDEX.md` + domain rule Markdowns) mounted read-only into the `pi` sandbox for lazy `grep_rules` / `read_file` exploration (supports 60+ rules with zero code changes, plus `SOP-Patcher` self-evolution in isolated sandboxes). |
| `packages/pi-audit-harness/` | **Captain & Teammate B** | **The Core Harness (TypeScript / Node 20+).** Implements `pi`-style Event-Driven Agent Loop, Case Filesystem Sandbox, 5 domain tools (including active visual `crop_and_zoom`), and 3 deterministic Kernel Hooks (`StopGateHook`, `MultimodalCompactionHook`, `SopEvolutionGateHook`). |
| `services/vision-worker/` | **Teammate B** | **Python Vision & Sandbox Compute Worker (FastAPI + Pillow/OCR).** Provides deterministic image clarity/glare scoring, high-res region cropping & de-glaring, OCR candidate bounding-box detection (`Block #1..N`), and arithmetic/tolerance verification. |
| `apps/web/` | **Teammate C** | **Next.js 14 + TypeScript + Tailwind 3-Pane Audit Workbench.** Displays Material BBox Overlay & Active Zoom crops (left), Live `pi` Harness Loop & Hook Interception Stream (center), and Three-State Verdict + Zero-Regression Gate Dashboard (right). |
| `datasets/` | **Teammate C** | Purely synthetic cross-border compliance cases (`generate_synthetic_cases.py` -> 16 multimodal cases with packaging, care/rating labels, blurry/glare samples, and certificates). |
| `adapters/huawei-agentarts/` | **Captain** | **Isolated Competition Adapter.** Wraps `pi-audit-harness` into Huawei Cloud AgentArts Managed Runtime (`POST /invocations` + `GET /ping` on ARM64 Docker) + MCP/OpenAPI bridge solely for competition submission. |

---

## 2. Five Signature Harness Engineering Rules

1. **Case-as-Filesystem Sandbox (`CaseSandbox`)**:
   - Every audit run mounts an isolated workspace: `evidence/` (read-only merchant materials + OCR block index), `rules/` (lazy-searchable compliance tree), and `scratch/` (writable cropped regions & verification artifacts).
2. **Active Visual Crop-and-Zoom (`inspect_visual_region`)**:
   - Never rely solely on single-pass full-image VLM guesses. When initial clarity or font size is borderline (`0.45 <= clarity_score < 0.75`), the Agent Loop autonomously invokes `inspect_visual_region` to crop, upscale, and de-glare the target region before deciding.
3. **Kernel Hook #1 — `StopGateHook` (Deterministic Verdict Veto)**:
   - Intercepts `before_stop` / final turn output. Vetoes completion and injects a corrective steering message back into the loop if:
     - Any `PASS` or `REJECT` finding lacks a valid `EvidenceAnchor` (`file_id`, `page`, `bbox`, `quote`);
     - An underlying critical region has `clarity_score < 0.65` yet the model attempts to output `PASS` instead of `UNCERTAIN`;
     - Fiber percentages or numeric tolerances contradict deterministic sandbox checks.
4. **Kernel Hook #2 — `MultimodalCompactionHook` (Image Token Folding)**:
   - Intercepts `after_tool_result` / context compaction. Once a high-res cropped image region has been verified and its OCR/VLM facts recorded, replaces older historical Base64 image blocks with compact `<VerifiedVisualDigest file_id="..." bbox="..." clarity="..." quote="..."/>` digests to prevent multimodal context explosion.
5. **Kernel Hook #3 — `SopEvolutionGateHook` (Noise-Resistant Self-Evolution)**:
   - When handling human reviewer feedback, critiques the feedback against authoritative `rules/` clauses first, applies valid edits inside a temporary sandbox branch, and runs the regression suite — **automatically rolling back if `regression_count > 0`**.
