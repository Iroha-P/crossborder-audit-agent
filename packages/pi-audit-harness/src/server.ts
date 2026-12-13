import { reviewListing, validListing } from "./listingReview.js";
import http from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runPiAuditHarness, type HarnessOptions, type AuditRequestPayload } from "./harness.js";
import { readDataset, runRegressionEvaluation, type EvalRequest } from "./evaluator.js";
import { SopEvolutionGate, type SopPatchProposal } from "./hooks/sopEvolutionGateHook.js";
import { fibers, reviewLabel, type LabelScan } from "./labelReview.js";
import { contractValidator } from "./schema.js";

const packageRoot = fileURLToPath(new URL(import.meta.url.includes("/dist/src/") ? "../../" : "../", import.meta.url));
const repoRoot = path.resolve(packageRoot, "../..");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

class BadRequest extends Error {}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { ...cors, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function readBytes(req: http.IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new BadRequest("Request too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const raw = await readBytes(req, 1024 * 1024);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new BadRequest("Invalid JSON request");
  }
}

function parseProposal(body: unknown): SopPatchProposal {
  const value = body as Partial<SopPatchProposal> | null;
  if (!value || typeof value.targetRuleFile !== "string" || typeof value.reviewerFeedback !== "string" ||
    (value.proposedMarkdownContent !== undefined && typeof value.proposedMarkdownContent !== "string")) {
    throw new BadRequest("Expected targetRuleFile, reviewerFeedback and optional proposedMarkdownContent");
  }
  return { targetRuleFile: value.targetRuleFile, reviewerFeedback: value.reviewerFeedback, proposedMarkdownContent: value.proposedMarkdownContent };
}

export function createHarnessServer(root = repoRoot, options: HarnessOptions = {}): http.Server {
  const auditRequest = contractValidator<AuditRequestPayload>(root, "audit", "AuditRequest");
  const evalRequest = contractValidator<EvalRequest>(root, "eval", "EvalRunRequest");
  const evolution = new SopEvolutionGate(root);
  const crops = new Map<string, Buffer>();
  const publishCrop = (image: Buffer) => {
    const id = randomUUID();
    if (crops.size >= 32) crops.delete(crops.keys().next().value!);
    crops.set(id, image);
    return `/api/v1/audit/crops/${id}`;
  };

  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (req.method === "OPTIONS") return sendJson(res, 200, { ok: true });
    if (req.method === "GET" && pathname === "/ping") return sendJson(res, 200, { status: "Healthy" });
    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { status: "ok", engine: "pi-audit-harness", sandbox: "isolated-fs" });
    }

    try {
      if (req.method === "POST" && pathname === "/api/v1/audit/listings") {
        const input = await readJson(req);
        if (!Array.isArray(input) || !input.length || input.length > 500 ||
            !input.every(validListing) || new Set(input.map(r => r.product_id)).size !== input.length) {
          throw new BadRequest("Provide 1–500 distinct product IDs, titles and arrays of single-line evidence.");
        }
        res.setHeader("Cache-Control", "no-store");
        return sendJson(res, 200, { items: input.map(reviewListing) });
      }
      if (req.method === "POST" && pathname === "/api/v1/audit/label") {
        const fiber = new URL(req.url!, "http://localhost").searchParams.get("fiber") ?? "";
        const mime = req.headers["content-type"] ?? "";
        if (!fibers.includes(fiber) || !["image/png", "image/jpeg"].includes(mime)) {
          throw new BadRequest("Expected a supported fiber and PNG or JPEG");
        }
        const bytes = await readBytes(req, 4 * 1024 * 1024);
        const base = options.visionWorkerUrl || process.env.VISION_WORKER_URL || "http://127.0.0.1:8001";
        const manual = { verdict: "UNCERTAIN", error: "OCR unavailable. Manual review required." };
        try {
          const scan = await fetch(new URL("/api/v1/vision/ocr", base), {
            method: "POST", headers: { "Content-Type": mime }, body: new Uint8Array(bytes),
            redirect: "error", signal: AbortSignal.timeout(16000),
          });
          if (scan.status === 422) return sendJson(res, 422, { error: "Invalid image" });
          if (!scan.ok) return sendJson(res, 503, manual);
          return sendJson(res, 200, reviewLabel(await scan.json() as LabelScan, fiber));
        } catch {
          return sendJson(res, 503, manual);
        }
      }
      if (req.method === "GET" && pathname === "/api/v1/cases") return sendJson(res, 200, readDataset(root));
      if (req.method === "GET" && pathname.startsWith("/api/v1/audit/crops/")) {
        const image = crops.get(pathname.slice("/api/v1/audit/crops/".length));
        if (!image) return sendJson(res, 404, { error: "Crop not found" });
        res.writeHead(200, { ...cors, "Content-Type": "image/png", "Content-Length": image.length, "Cache-Control": "private, max-age=600" });
        res.end(image);
        return;
      }
      if (req.method === "POST" && (pathname === "/api/v1/audit/run" || pathname === "/invocations")) {
        const body = await readJson(req);
        if (!auditRequest(body) || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.case_id) ||
          new Set(body.materials.map(material => material.file_id)).size !== body.materials.length ||
          body.materials.some(material => (material.page_count ?? 1) > 100)) {
          throw new BadRequest("Expected an AuditRequest with a valid case ID, unique materials and at most 100 pages per material");
        }
        const result = await runPiAuditHarness(body, root, { ...options, ruleOverlay: evolution.snapshot(), publishCrop });
        return sendJson(res, 200, result);
      }
      if (req.method === "POST" && pathname === "/api/v1/eval/run") {
        const body = await readJson(req);
        if (!evalRequest(body) || !["v1.0", "v2.0"].includes(body.baseline_version) ||
          !["v1.0", "v2.0"].includes(body.candidate_version)) throw new BadRequest("Expected v1.0 or v2.0 evaluation versions");
        if (body.case_ids?.length) {
          const known = new Set(readDataset(root).cases.map(c => c.case_id));
          if (body.case_ids.some(id => !known.has(id))) throw new BadRequest("Unknown evaluation case ID");
        }
        const active = { ...options, ruleOverlay: evolution.snapshot() };
        return sendJson(res, 200, await runRegressionEvaluation(body, root, { baseline: active, candidate: active }));
      }
      if (req.method === "POST" && pathname === "/api/v1/sop/evolve") {
        const proposal = parseProposal(await readJson(req));
        const result = await evolution.apply(proposal, (baseline, candidate) => runRegressionEvaluation({
          baseline_version: "v2.0", candidate_version: "v2.0",
        }, root, { baseline: { ...options, ruleOverlay: baseline }, candidate: { ...options, ruleOverlay: candidate } }));
        return sendJson(res, 200, result);
      }
      return sendJson(res, 404, { error: `Route not found: ${pathname}` });
    } catch (error) {
      if (error instanceof BadRequest) return sendJson(res, 400, { error: error.message });
      console.error("Harness request failed", error);
      return sendJson(res, 500, { error: "Harness request failed" });
    }
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT || 8000);
  createHarnessServer().listen(port, "0.0.0.0", () => {
    console.log(`[pi-audit-harness] listening on http://0.0.0.0:${port}`);
  });
}
