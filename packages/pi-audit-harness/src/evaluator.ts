import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { runPiAuditHarness, type HarnessOptions } from "./harness.js";
import { CaseSandbox } from "./sandbox.js";
import { readSidecar, sameBox, type Sidecar } from "./vision.js";
import { validAnchor } from "./hooks/stopGateHook.js";
import type { AuditRequestPayload, AuditResponse, RuleVersion, Verdict } from "./types.js";

interface DatasetCase {
  case_id: string;
  request: AuditRequestPayload;
  expected_verdict_v1: Verdict;
  expected_verdict_v2: Verdict;
}
export interface EvalRequest {
  baseline_version: RuleVersion;
  candidate_version: RuleVersion;
  case_ids?: string[];
}

interface Metrics {
  rule_version: RuleVersion;
  total_cases: number;
  verdict_accuracy: number;
  evidence_hit_rate: number;
  uncertain_precision: number;
  avg_latency_ms: number;
}
type ChangeCategory = "UNCHANGED_CORRECT" | "EXPECTED_POLICY_SHIFT" | "IMPROVED_FIX" | "REGRESSION_FAILURE";
interface CaseDiff {
  case_id: string;
  title: string;
  expected_verdict_v1: Verdict;
  actual_verdict_v1: Verdict;
  expected_verdict_v2: Verdict;
  actual_verdict_v2: Verdict;
  change_category: ChangeCategory;
  evidence_matched: boolean;
  note?: string;
}
export interface EvalResponse {
  eval_id: string;
  timestamp: string;
  release_gate_passed: boolean;
  regression_count: number;
  baseline_metrics: Metrics;
  candidate_metrics: Metrics;
  case_diffs: CaseDiff[];
}

export function readDataset(repoRoot: string): { total: number; cases: DatasetCase[] } {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, "datasets", "cases_index.json"), "utf8"));
}

function matchesFixture(response: AuditResponse, fixture: Sidecar | undefined): boolean {
  if (!fixture || !response.rule_results.length) return false;
  return response.rule_results.every(rule => rule.evidence_anchors.length > 0 && rule.evidence_anchors.every(anchor => {
    if (!validAnchor(anchor)) return false;
    const page = fixture.materials.find(m => m.file_id === anchor.file_id &&
      m.material_type === anchor.material_type)?.pages.find(p => p.page === anchor.page);
    if (!page) return false;
    return page.blocks.some(block => sameBox(block.bbox, anchor.bbox) &&
      (anchor.quote.trim() ? block.is_legible && block.quote.trim() === anchor.quote.trim() :
        rule.verdict === "UNCERTAIN" && !block.is_legible && anchor.confidence === 0)) ||
      (rule.verdict === "UNCERTAIN" && !page.is_legible && !anchor.quote && anchor.confidence === 0 && sameBox(page.bbox, anchor.bbox));
  }));
}

function comparison(actual: Verdict, expected: Verdict, evidence: boolean, latency: number) {
  return { correct: actual === expected, evidence, uncertain: actual === "UNCERTAIN", latency };
}
function metrics(version: RuleVersion, samples: Array<ReturnType<typeof comparison>>): Metrics {
  const count = samples.length;
  const correct = samples.filter(s => s.correct).length;
  const uncertain = samples.filter(s => s.uncertain);
  return {
    rule_version: version, total_cases: count, verdict_accuracy: correct / count,
    evidence_hit_rate: samples.filter(s => s.evidence).length / count,
    uncertain_precision: uncertain.length ? uncertain.filter(s => s.correct).length / uncertain.length : 0,
    avg_latency_ms: Math.round(samples.reduce((total, s) => total + s.latency, 0) / count),
  };
}

export async function runRegressionEvaluation(
  request: EvalRequest, repoRoot: string,
  options: { baseline?: HarnessOptions; candidate?: HarnessOptions } = {},
): Promise<EvalResponse> {
  const dataset = readDataset(repoRoot);
  const requested = new Set(request.case_ids ?? []);
  const selected = dataset.cases.filter(c => !requested.size || requested.has(c.case_id));
  if (!selected.length || (requested.size && selected.length !== requested.size)) throw new Error("Unknown evaluation case ID");

  const case_diffs: CaseDiff[] = [];
  const baselineSamples: Array<ReturnType<typeof comparison>> = [];
  const candidateSamples: Array<ReturnType<typeof comparison>> = [];
  const expected = (item: DatasetCase, version: RuleVersion) =>
    version === "v1.0" ? item.expected_verdict_v1 : item.expected_verdict_v2;
  for (const item of selected) {
    const sandbox = new CaseSandbox(item.case_id, repoRoot);
    let fixture;
    try { fixture = readSidecar(sandbox); }
    finally { sandbox.cleanup(); }
    const baseline = await runPiAuditHarness({ ...item.request, rule_version: request.baseline_version },
      repoRoot, { ...options.baseline, deterministic: true });
    const candidate = await runPiAuditHarness({ ...item.request, rule_version: request.candidate_version },
      repoRoot, { ...options.candidate, deterministic: true });
    const expectedBaseline = expected(item, request.baseline_version);
    const expectedCandidate = expected(item, request.candidate_version);
    const base = comparison(baseline.overall_verdict, expectedBaseline, matchesFixture(baseline, fixture), baseline.total_latency_ms);
    const next = comparison(candidate.overall_verdict, expectedCandidate, matchesFixture(candidate, fixture), candidate.total_latency_ms);
    baselineSamples.push(base);
    candidateSamples.push(next);

    let change: ChangeCategory = "UNCHANGED_CORRECT";
    let note: string | undefined;
    if (!next.correct || !next.evidence) {
      change = "REGRESSION_FAILURE";
      note = !next.correct ? "Candidate verdict differs from the versioned fixture." : "Candidate evidence differs from the sidecar.";
    } else if (!base.correct || !base.evidence) {
      change = "IMPROVED_FIX";
    } else if (expectedBaseline !== expectedCandidate) {
      change = "EXPECTED_POLICY_SHIFT";
    }
    case_diffs.push({
      case_id: item.case_id, title: item.request.declaration.title,
      expected_verdict_v1: expectedBaseline, actual_verdict_v1: baseline.overall_verdict,
      expected_verdict_v2: expectedCandidate, actual_verdict_v2: candidate.overall_verdict,
      change_category: change, evidence_matched: next.evidence, note,
    });
  }
  const regression_count = case_diffs.filter(diff => diff.change_category === "REGRESSION_FAILURE").length;
  return {
    eval_id: `eval_${randomUUID()}`, timestamp: new Date().toISOString(),
    release_gate_passed: regression_count === 0, regression_count,
    baseline_metrics: metrics(request.baseline_version, baselineSamples),
    candidate_metrics: metrics(request.candidate_version, candidateSamples),
    case_diffs,
  };
}
