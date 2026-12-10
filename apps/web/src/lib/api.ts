import mockBundle from "@/data/audit_samples.json";
import {
  AuditRequest,
  AuditResponse,
  EvalRunResponse,
  RuleVersion,
} from "@/types/audit";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";

export interface CanonicalMockPair {
  request: AuditRequest;
  response: AuditResponse;
}

export function getMockCases(): CanonicalMockPair[] {
  return mockBundle.audit_cases as unknown as CanonicalMockPair[];
}

export async function executeAudit(
  request: AuditRequest,
  mode: "mock" | "live"
): Promise<AuditResponse> {
  if (mode === "live") {
    const res = await fetch(`${API_BASE}/api/v1/audit/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!res.ok) {
      throw new Error(`Backend audit failed (${res.status})`);
    }
    return (await res.json()) as AuditResponse;
  }

  // Simulate Huawei AgentArts step-by-step trace latency in Mock mode
  await new Promise((r) => setTimeout(r, 450));
  const pairs = getMockCases();
  const hit =
    pairs.find((p) => p.request.case_id === request.case_id) || pairs[0];
  const cloned: AuditResponse = JSON.parse(JSON.stringify(hit.response));
  cloned.rule_version = request.rule_version;
  cloned.execution_source = "CONTRACT_MOCK";

  if (request.case_id === "CASE-001" && request.rule_version === "v1.0") {
    cloned.overall_verdict = "PASS";
    cloned.summary =
      "基线 v1.0 放行：B001 v1.0 允许 ±5% 统一纤维公差，水洗标含 4% Spandex 未超阈值（切换至 v2.0 严格版将零容忍拦截）。";
    cloned.rule_results = cloned.rule_results.map((rr) =>
      rr.rule_id === "B001"
        ? {
            ...rr,
            rule_version: "v1.0",
            verdict: "PASS",
            reasoning:
              "B001 v1.0 对所有纤维采用 ±5% 宽容度，实测 4.2% Spandex 落在容差内。",
          }
        : rr
    );
  }
  return cloned;
}

export async function executeRegressionEval(
  baselineVersion: RuleVersion,
  candidateVersion: RuleVersion,
  mode: "mock" | "live"
): Promise<EvalRunResponse> {
  if (mode === "live") {
    const res = await fetch(`${API_BASE}/api/v1/eval/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseline_version: baselineVersion,
        candidate_version: candidateVersion,
      }),
    });
    if (!res.ok) {
      throw new Error(`Backend eval failed (${res.status})`);
    }
    return (await res.json()) as EvalRunResponse;
  }
  await new Promise((r) => setTimeout(r, 350));
  return mockBundle.regression_eval_sample as unknown as EvalRunResponse;
}
