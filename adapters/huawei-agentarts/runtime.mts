import http from "node:http";
import { fileURLToPath } from "node:url";
import { runPiAuditHarness, type AuditRequestPayload } from "../../packages/pi-audit-harness/src/harness.js";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const port = Number(process.env.PORT || 8080);

function sendJson(response: http.ServerResponse, status: number, body: object): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url || "/", "http://localhost").pathname;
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
    for await (const chunk of request) chunks.push(chunk);
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!payload?.case_id || !payload.declaration || !Array.isArray(payload.materials) ||
        payload.materials.length === 0 || !["v1.0", "v2.0"].includes(payload.rule_version)) {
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
  } catch (error) {
    console.error("Audit invocation failed", error);
    sendJson(response, 500, { error: "Audit invocation failed" });
  }
});

server.listen(port, "0.0.0.0");
