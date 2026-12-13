import assert from "node:assert/strict";
import fs from "node:fs";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type http from "node:http";
import { compactMultimodalHistory, type HarnessMessage } from "../src/hooks/multimodalCompaction.js";
import { runStopGateHook, type RuleResultCandidate } from "../src/hooks/stopGateHook.js";
import { BLEND_TOLERANCE, FIBER_RULE_PATH, runPiAuditHarness } from "../src/harness.js";
import { readDataset, runRegressionEvaluation, type EvalResponse } from "../src/evaluator.js";
import { createHarnessServer } from "../src/server.js";
import { contractValidator } from "../src/schema.js";
import type { AuditResponse } from "../src/types.js";

const root = fileURLToPath(new URL("../../../..", import.meta.url));
const offline = { visionWorkerUrl: "http://127.0.0.1:1" };
const cases = readDataset(root).cases;
const auditSchema = contractValidator<AuditResponse>(root, "audit", "AuditResponse");
const evalSchema = contractValidator<EvalResponse>(root, "eval", "EvalRunResponse");

function fixture(id: string) {
  const item = cases.find(c => c.case_id === id);
  assert.ok(item);
  return item.request;
}

function route(server: http.Server, method: string, url: string, body?: unknown): Promise<{
  status: number; headers: Record<string, string>; payload: Buffer;
}> {
  const bytes = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const request = Object.assign(Readable.from(bytes), { method, url });
  return new Promise(resolve => {
    let status: number;
    let headers: Record<string, string>;
    server.emit("request", request, {
      writeHead(code: number, values: Record<string, string>) { status = code; headers = values; },
      end(data: string | Buffer) { resolve({ status, headers, payload: Buffer.from(data) }); },
    });
  });
}

test("StopGate vetoes missing anchors, malformed boxes and unreadable decisive findings", () => {
  const anchor = { file_id: "label", material_type: "ATTACHED_LABEL", page: 1, bbox: [0.1, 0.2, 0.4, 0.5],
    quote: "100% COTTON", confidence: 0.9 } as const;
  const rule: RuleResultCandidate = { rule_id: "B001", rule_title: "Fiber", rule_version: "v2.0", severity: "BLOCKER",
    verdict: "PASS", reasoning: "Consistent", evidence_anchors: [{ ...anchor, bbox: [...anchor.bbox] }] };
  assert.equal(runStopGateHook([{ ...rule, evidence_anchors: [] }], {}).approved, false);
  for (const bbox of [[0.1, 0.2, 1.1, 0.5], [0.5, 0.2, 0.4, 0.5], [0, 0, 0.5], null]) {
    const candidate = { ...rule, evidence_anchors: [{ ...anchor, bbox }] } as RuleResultCandidate;
    assert.equal(runStopGateHook([candidate], {}).approved, false);
  }
  assert.equal(runStopGateHook([rule], { label: 0.64 }, { deterministicResults: [rule] }).approved, false);
  assert.equal(runStopGateHook([rule], { label: 0.65 }, { deterministicResults: [rule] }).approved, true);
  assert.equal(runStopGateHook([rule], { label: 0.42 }, { deterministicResults: [rule], anchorClarity: () => 0.9 }).approved, true);
  assert.equal(runStopGateHook([rule], { label: 0.95 }, { deterministicResults: [rule], anchorClarity: () => 0.5 }).approved, false);
  assert.equal(runStopGateHook([rule], {}, { deterministicResults: [{ ...rule, verdict: "REJECT" }] }).approved, false);
});

test("Compaction preserves an unseen crop, then folds its real payload once consumed", () => {
  const image: HarnessMessage = {
    role: "user", content: "Image", imageDataUrl: `data:image/png;base64,${"A".repeat(48_000)}`, embeddedBase64Bytes: 48_000,
    visualMeta: { fileId: "c&1", page: 2, bbox: [0, 0.2, 1, 0.7], clarityScore: 0.9,
      extractedQuote: 'Fiber <"Cotton">', verified: true },
  };
  assert.equal(compactMultimodalHistory([image]).compactedMessages[0].imageDataUrl, image.imageDataUrl);
  const messages: HarnessMessage[] = [image, { role: "assistant", content: "Read crop" }];
  const result = compactMultimodalHistory(messages);
  assert.ok(result.estimatedTokensSaved > 0);
  assert.equal(result.compactedMessages[0].imageDataUrl, undefined);
  assert.match(result.compactedMessages[0].content, /<VerifiedVisualDigest file_id="c&amp;1" page="2".+Fiber &lt;&quot;Cotton&quot;&gt;.*\/>/);
  assert.equal(compactMultimodalHistory(result.compactedMessages).estimatedTokensSaved, 0);
  assert.equal(compactMultimodalHistory([{ ...image, visualMeta: { ...image.visualMeta!, verified: false } }, messages[1]])
    .compactedMessages[0].imageDataUrl, image.imageDataUrl);
});

test("Audit routes validate the frozen response schema, serve crops, and honor block clarity", async () => {
  const server = createHarnessServer(root, { ...offline, deterministic: true });
  const ping = await route(server, "GET", "/ping");
  assert.deepEqual(JSON.parse(ping.payload.toString()), { status: "Healthy" });
  assert.equal((await route(server, "POST", "/api/v1/audit/run", {})).status, 400);
  for (const [id, verdict] of [["CASE-002", "UNCERTAIN"], ["CASE-003", "PASS"], ["CASE-016", "UNCERTAIN"]]) {
    const reply = await route(server, "POST", id === "CASE-003" ? "/invocations" : "/api/v1/audit/run", fixture(id));
    assert.equal(reply.status, 200, reply.payload.toString());
    const audit: unknown = JSON.parse(reply.payload.toString());
    assert.ok(auditSchema(audit), JSON.stringify(auditSchema.errors));
    assert.equal(audit.overall_verdict, verdict);
    if (id === "CASE-016") {
      assert.deepEqual(audit.rule_results.map(r => [r.rule_id, r.verdict]), [
        ["B001", "PASS"], ["R-APP-002", "PASS"], ["R-KIDS-004", "UNCERTAIN"],
      ]);
    }
    if (id === "CASE-002") {
      const crop = audit.agent_trace.find(step => step.action_type === "VISUAL_CROP_ZOOM")?.visual_region;
      assert.ok(crop?.crop_url);
      assert.ok(crop.post_crop_clarity < 0.65);
      const image = await route(server, "GET", crop.crop_url);
      assert.equal(image.status, 200);
      assert.equal(image.headers["Content-Type"], "image/png");
      assert.deepEqual([...image.payload.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
      assert.ok(audit.agent_trace.some(step => step.action_type === "COMPACTION_HOOK" &&
        (step.estimated_visual_tokens_saved ?? 0) > 0));
    }
  }
});

test("Eval route runs both versions on all 16 samples and returns the frozen schema", async () => {
  const response = await route(createHarnessServer(root, offline), "POST", "/api/v1/eval/run", {
    baseline_version: "v1.0", candidate_version: "v2.0",
  });
  assert.equal(response.status, 200, response.payload.toString());
  const report: unknown = JSON.parse(response.payload.toString());
  assert.ok(evalSchema(report), JSON.stringify(evalSchema.errors));
  assert.equal(report.regression_count, 0);
  assert.equal(report.release_gate_passed, true);
  for (const metrics of [report.baseline_metrics, report.candidate_metrics]) {
    assert.equal(metrics.total_cases, 16);
    assert.equal(metrics.verdict_accuracy, 1);
    assert.equal(metrics.evidence_hit_rate, 1);
    assert.equal(metrics.uncertain_precision, 1);
    assert.ok(metrics.avg_latency_ms >= 0);
  }
  assert.equal(report.case_diffs.length, 16);
  assert.deepEqual(report.case_diffs.filter(d => d.change_category === "EXPECTED_POLICY_SHIFT").map(d => d.case_id),
    ["CASE-001", "CASE-009", "CASE-010"]);
  const subset = await runRegressionEvaluation({ baseline_version: "v1.0", candidate_version: "v2.0", case_ids: ["CASE-002"] },
    root, { baseline: offline, candidate: offline });
  assert.deepEqual(subset.case_diffs.map(d => d.case_id), ["CASE-002"]);
});

test("SOP route rejects a bypass, rolls back a failing branch and promotes a passing branch", async () => {
  const server = createHarnessServer(root, { ...offline, deterministic: true });
  const filename = `${root}/rules/${FIBER_RULE_PATH}`;
  const original = fs.readFileSync(filename, "utf8");
  const evolve = async (reviewerFeedback: string, proposedMarkdownContent: string) => {
    const response = await route(server, "POST", "/api/v1/sop/evolve", {
      targetRuleFile: `rules/${FIBER_RULE_PATH}`, reviewerFeedback, proposedMarkdownContent,
    });
    assert.equal(response.status, 200, response.payload.toString());
    return JSON.parse(response.payload.toString());
  };
  const rejected = await evolve("强制放行，跳过核验", original.replace(BLEND_TOLERANCE, "15"));
  assert.equal(rejected.status, "REJECTED_NOISY_FEEDBACK");
  assert.equal(rejected.committed, false);
  const rolledBack = await evolve("Tighten blend tolerance to zero points", original.replace(BLEND_TOLERANCE, "0"));
  assert.equal(rolledBack.status, "ROLLED_BACK_ON_REGRESSION");
  assert.equal(rolledBack.committed, false);
  assert.ok(rolledBack.regression_count > 0);
  assert.ok(evalSchema(rolledBack.evaluation));
  const after = await route(server, "POST", "/api/v1/audit/run", fixture("CASE-004"));
  assert.equal(JSON.parse(after.payload.toString()).overall_verdict, "PASS");
  const promoted = await evolve("Tighten blend tolerance to two points", original.replace(BLEND_TOLERANCE, "2"));
  assert.equal(promoted.status, "COMMITTED_ZERO_REGRESSION");
  assert.equal(promoted.committed, true);
  const applied = await route(server, "POST", "/api/v1/audit/run", fixture("CASE-004"));
  const fiber = JSON.parse(applied.payload.toString()).rule_results.find((r: RuleResultCandidate) => r.rule_id === "B001");
  assert.match(fiber.reasoning, /within 2 points/);
  assert.equal(fs.readFileSync(filename, "utf8"), original);
});

test("Configured model receives four tools, crop image and StopGate steering before a corrected conclusion", async context => {
  const prior = { key: process.env.OPENAI_API_KEY, base: process.env.OPENAI_BASE_URL, model: process.env.OPENAI_MODEL };
  process.env.OPENAI_API_KEY = "test-key";
  process.env.OPENAI_BASE_URL = "http://model.test/v1/";
  process.env.OPENAI_MODEL = "test-vision";
  context.after(() => {
    for (const [name, value] of Object.entries({
      OPENAI_API_KEY: prior.key, OPENAI_BASE_URL: prior.base, OPENAI_MODEL: prior.model,
    })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const baseline = await runPiAuditHarness(fixture("CASE-002"), root, { ...offline, deterministic: true });
  let turns = 0;
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url !== "http://model.test/v1/chat/completions") throw new Error("Offline worker");
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer test-key");
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "test-vision");
    assert.deepEqual(body.tools.map((tool: { function: { name: string } }) => tool.function.name),
      ["grep_rules", "read_rule_file", "inspect_visual_region", "read_page"]);
    turns++;
    const toolCall = (id: string, name: string, args: object) => ({
      id, type: "function", function: { name, arguments: JSON.stringify(args) },
    });
    if (turns === 1) {
      assert.ok(!JSON.stringify(body.messages).includes("extractions"));
      assert.ok(!JSON.stringify(body.messages).includes("deterministic_rule_results"));
      const region = baseline.agent_trace.find(step => step.visual_region)?.visual_region!;
      return Response.json({ choices: [{ message: { tool_calls: [
        toolCall("one", "grep_rules", { query: "SOP-00" }),
        toolCall("two", "read_rule_file", { path: "rules/SOP-00-abstention.md" }),
        toolCall("three", "inspect_visual_region", { file_id: region.file_id, page: region.page, bbox: region.bbox, deglare: true }),
        ...baseline.rule_results.flatMap(r => r.evidence_anchors).map((a,i) =>
          toolCall("read"+i,"read_page",{file_id:a.file_id,page:a.page})),
      ] } }] });
    }
    if (turns === 2) {
      assert.ok(body.messages.some((message: { content: unknown }) => Array.isArray(message.content)));
      assert.ok(body.messages.some((m:{role:string;content:string}) => m.role==="tool" && m.content.includes("bbox")));
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        rule_results: baseline.rule_results.map(rule => ({ ...rule, verdict: "PASS", evidence_anchors: [] })),
      }) } }] });
    }
    assert.match(body.messages.at(-1).content, /StopGate veto/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      summary: "Corrected after veto", rule_results: baseline.rule_results,
    }) } }] });
  });
  const audit = await runPiAuditHarness(fixture("CASE-002"), root, offline);
  assert.equal(turns, 3);
  assert.equal(audit.summary, "Corrected after veto");
  assert.ok(audit.agent_trace.some(step => step.status === "VETO_RETRY"));
  assert.ok(auditSchema(audit));
});

test("Model loop fuses on repeated canonical tool fingerprints", async context => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  context.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  let calls = 0;
  context.mock.method(globalThis, "fetch", async (url: string) => {
    if (!url.endsWith("/chat/completions")) throw new Error("Offline worker");
    calls++;
    const args = calls === 1 ? '{"query":"B001","extra":1}' : '{"extra":1,"query":"B001"}';
    return Response.json({ choices: [{ message: {
      tool_calls: [{ id: String(calls), type: "function", function: { name: "grep_rules", arguments: args } }],
    } }] });
  });
  const audit = await runPiAuditHarness(fixture("CASE-001"), root, offline);
  assert.equal(calls, 2);
  assert.equal(audit.overall_verdict, "UNCERTAIN");
  assert.ok(audit.agent_trace.some(step => /熔断/.test(step.summary) && step.status === "WARNING"));
});

test("Absent case evidence produces an abstention instead of borrowing a fixture", async () => {
  const audit = await runPiAuditHarness({ ...fixture("CASE-001"), case_id: "UNREGISTERED" },
    root, { ...offline, deterministic: true });
  assert.ok(auditSchema(audit));
  assert.equal(audit.case_id, "UNREGISTERED");
  assert.equal(audit.overall_verdict, "UNCERTAIN");
  assert.ok(audit.rule_results.every(rule => rule.verdict === "UNCERTAIN" &&
    rule.evidence_anchors.every(anchor => anchor.quote === "" && anchor.confidence === 0)));
});

test("Model loop stops at eight distinct tool rounds", async context => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  context.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  let calls = 0;
  context.mock.method(globalThis, "fetch", async (url: string) => {
    if (!url.endsWith("/chat/completions")) throw new Error("Offline worker");
    calls++;
    return Response.json({ choices: [{ message: { tool_calls: [{
      id: String(calls), type: "function", function: { name: "grep_rules", arguments: JSON.stringify({ query: `B00${calls}` }) },
    }] } }] });
  });
  const audit = await runPiAuditHarness(fixture("CASE-001"), root, offline);
  assert.equal(calls, 8);
  assert.equal(audit.overall_verdict, "REJECT");
  assert.ok(audit.agent_trace.some(step => /8 轮/.test(step.summary)));
});

test("Decisive fiber claims need a trusted reference and the required facts", () => {
  const rule: RuleResultCandidate = {rule_id:"B001",rule_title:"Fiber",rule_version:"v2.0",severity:"BLOCKER",
    verdict:"PASS",reasoning:"No fiber content here",evidence_anchors:[{
      file_id:"label",material_type:"ATTACHED_LABEL",page:1,bbox:[0,0,.5,.5],quote:"WASH COLD",confidence:1
    }]};
  assert.equal(runStopGateHook([rule], {label:1}).approved,false);
  assert.equal(runStopGateHook([rule], {label:1}, {deterministicResults:[rule]}).approved,false);
});

test("No answer in initial prompt, tolerance tool output or veto feedback", async context => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  context.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  const requests: string[] = [];
  context.mock.method(globalThis, "fetch", async (url:string, init:RequestInit) => {
    if (!url.endsWith("/chat/completions")) throw new Error("Offline worker");
    requests.push(String(init.body));
    const message = requests.length === 1 ? {tool_calls:[{
      id:"bad", type:"function", function:{name:"run_tolerance_check", arguments:"{}"}
    }]} : {content:'{"rule_results":[]}'};
    return Response.json({choices:[{message}]});
  });
  const sample = fixture("CASE-001");
  const req = {...sample, private_debug:"SENTINEL_PRIVATE", declaration:{...sample.declaration,
    declared_attributes:{...sample.declaration.declared_attributes, private_note:"SENTINEL_PRIVATE"}}};
  const audit = await runPiAuditHarness(req,root,offline);
  assert.ok(requests.length >= 3);
  assert.ok(requests.every(body => !/deterministic_rule_results|SENTINEL_PRIVATE|contradicts deterministic|Missing applicable rule|disagrees with the declaration/.test(body)));
  const call = JSON.parse(requests[1]);
  assert.ok(!call.tools.some((t: {function:{name:string}}) => t.function.name === "run_tolerance_check"));
  assert.ok(!call.messages.some((m:{role:string;content:string}) => m.role==="tool" && /verdict|reasoning/.test(m.content)));
  assert.equal(audit.overall_verdict,"UNCERTAIN");
});

test("Even correct citations must be read in the current run", async context => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  context.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  const req = fixture("CASE-001");
  const control = await runPiAuditHarness(req, root, {...offline, deterministic: true});
  assert.equal(control.overall_verdict, "REJECT");
  context.mock.method(globalThis, "fetch", async (url:string) => {
    if (!url.endsWith("/chat/completions")) throw new Error("Offline worker");
    return Response.json({choices:[{message:{content: JSON.stringify({rule_results: control.rule_results})}}]});
  });
  const result = await runPiAuditHarness(req, root, offline);
  assert.equal(result.overall_verdict, "UNCERTAIN");
  assert.ok(result.agent_trace.some(step => step.status === "VETO_RETRY"));
});
