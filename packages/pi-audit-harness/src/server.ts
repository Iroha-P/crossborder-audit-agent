import http from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runPiAuditHarness, type HarnessOptions, type AuditRequestPayload } from "./harness.js";
import { readDataset, runRegressionEvaluation, type EvalRequest } from "./evaluator.js";
import { SopEvolutionGate, type SopPatchProposal } from "./hooks/sopEvolutionGateHook.js";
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

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new BadRequest("JSON request exceeds 1 MiB");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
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
