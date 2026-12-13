import { contractValidator } from "../../packages/pi-audit-harness/src/schema.js";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { runPiAuditHarness, type AuditRequestPayload } from "../../packages/pi-audit-harness/src/harness.js";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const port = Number(process.env.PORT || 8080);

const validate = contractValidator<AuditRequestPayload>(repoRoot, "audit", "AuditRequest");

function sendJson(response: http.ServerResponse, status: number, body: object): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

const server = http.createServer(async (request, response) => {
  const pathname = request.url?.split("?")[0];
  if (request.method === "GET" && pathname === "/ping") {
    sendJson(response, 200, { status: "Healthy" });
    return;
  }
  if (request.method !== "POST" || pathname !== "/invocations") {
    sendJson(response, 404, { error: "Route not found" });
    return;
  }

  let payload: AuditRequestPayload;
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 1024 * 1024) {
        sendJson(response, 413, { error: "Request too large" });
        return;
      }
      chunks.push(chunk);
    }
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!validate(payload) || !/^[a-zA-Z0-9_-]{1,100}$/.test(payload.case_id) ||
        !["v1.0", "v2.0"].includes(payload.rule_version) || !payload.materials.length ||
        new Set(payload.materials.map(m => m.file_id)).size !== payload.materials.length ||
        payload.materials.some(m => (m.page_count ?? 1) > 100)) {
      sendJson(response, 400, { error: "Expected an AuditRequest payload" });
      return;
    }
  } catch {
    sendJson(response, 400, { error: "Invalid JSON request" });
    return;
  }

  try {
    const result = await runPiAuditHarness(payload, repoRoot);
    sendJson(response, 200, result);
  } catch {
    sendJson(response, 500, { error: "Audit invocation failed" });
  }
});

server.listen(port, "0.0.0.0");
