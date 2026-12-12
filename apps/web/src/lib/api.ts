import mockBundle from "@/data/audit_samples.json";
import type {
  AuditMaterial,
  AuditRequest,
  AuditResponse,
  CaseList,
  EngineMode,
  EvalRunResponse,
  RuleVersion,
  SopProposal,
  SopResult,
  SopScenario,
} from "@/types/audit";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const mock = mockBundle as unknown as {
  dataset: CaseList;
  audits: Record<string, Record<RuleVersion, AuditResponse>>;
  evaluation: EvalRunResponse;
  sop: Record<SopScenario, SopResult>;
  proposals: Record<SopScenario, SopProposal>;
};

async function request<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    signal,
    cache: "no-store",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(`${path} · HTTP ${response.status}${payload?.error ? ` · ${payload.error}` : ""}`);
  }
  return response.json();
}

export const mockCases = mock.dataset.cases;
export const mockEvaluation = mock.evaluation;

export function getMockAudit(caseId: string, version: RuleVersion) {
  return mock.audits[caseId]?.[version];
}

export async function fetchCases(signal: AbortSignal) {
  const list = await request<CaseList>("/api/v1/cases", signal);
  if (!Array.isArray(list.cases) || list.cases.length === 0) {
    throw new Error("Harness 返回的案例列表为空");
  }
  return list.cases;
}

export async function executeAudit(input: AuditRequest, mode: EngineMode, signal: AbortSignal) {
  if (mode === "live") return request<AuditResponse>("/api/v1/audit/run", signal, input);
  const response = getMockAudit(input.case_id, input.rule_version);
  if (!response) throw new Error(`缺少案例 ${input.case_id} 的回放数据`);
  return response;
}

export async function executeRegressionEval(signal: AbortSignal) {
  return request<EvalRunResponse>("/api/v1/eval/run", signal, {
    baseline_version: "v1.0",
    candidate_version: "v2.0",
  });
}

export async function evolveSop(scenario: SopScenario, mode: EngineMode, signal: AbortSignal) {
  if (mode === "mock") return mock.sop[scenario];
  return request<SopResult>("/api/v1/sop/evolve", signal, mock.proposals[scenario]);
}

export function getCropUrl(path?: string) {
  return path ? new URL(path, `${API_BASE}/`).href : undefined;
}

export function materialPageUrl(material: AuditMaterial, page: number) {
  if (material.mime_type !== "application/pdf" && !/\.pdf(?:[?#]|$)/i.test(material.file_url)) {
    return material.file_url;
  }
  const path = material.file_url.split(/[?#]/, 1)[0];
  return `${path.replace(/\.pdf$/i, "")}_page${page}.png${material.file_url.slice(path.length)}`;
}
