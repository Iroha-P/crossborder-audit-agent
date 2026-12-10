import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AuditRequestPayload, runPiAuditHarness } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.PORT || 8000);

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(JSON.stringify(payload));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    sendJson(res, 200, { ok: true });
    return;
  }

  const url = new URL(req.url || "/", `http://localhost:${PORT}`);

  if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/ping")) {
    sendJson(res, 200, {
      status: "ok",
      engine: "pi-audit-harness",
      sandbox: "isolated-fs",
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/v1/cases") {
    const idxPath = path.join(REPO_ROOT, "datasets", "cases_index.json");
    if (fs.existsSync(idxPath)) {
      sendJson(res, 200, JSON.parse(fs.readFileSync(idxPath, "utf-8")));
      return;
    }
    const mocks = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "contracts", "mocks", "audit_samples.json"), "utf-8")
    );
    sendJson(res, 200, { cases: mocks.audit_cases.map((m: { request: unknown }) => m.request) });
    return;
  }

  if (
    req.method === "POST" &&
    (url.pathname === "/api/v1/audit/run" || url.pathname === "/invocations")
  ) {
    try {
      const body = JSON.parse((await readBody(req)) || "{}") as AuditRequestPayload;
      const result = await runPiAuditHarness(body, REPO_ROOT);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Bad request" });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/v1/eval/run") {
    const mocks = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "contracts", "mocks", "audit_samples.json"), "utf-8")
    );
    const report = {
      ...mocks.regression_eval_sample,
      timestamp: new Date().toISOString(),
    };
    sendJson(res, 200, report);
    return;
  }

  sendJson(res, 404, { error: `Route not found: ${url.pathname}` });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[pi-audit-harness] listening on http://0.0.0.0:${PORT}`);
});
