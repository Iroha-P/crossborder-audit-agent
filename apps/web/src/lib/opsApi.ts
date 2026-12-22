import type { AuditRequest, AuditResponse, CaseEntry } from "@/types/audit";
import type {
  OpsAnalyticsBundle,
  OpsAuditRun,
  OpsFaq,
  OpsHealth,
  OpsRequirement,
  OpsRunLookup,
  OpsTicketDetail,
  OpsTicketSummary,
} from "@/types/ops";

export const OPS_API_BASE = (
  process.env.NEXT_PUBLIC_OPS_API_BASE_URL || "http://127.0.0.1:8010"
).replace(/\/+$/, "");

async function opsReq<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${OPS_API_BASE}${path}`, {
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => null);
    throw new Error(err?.error || `${path} · HTTP ${resp.status}`);
  }
  return resp.json();
}

export function o2AssetUrl(relativePath: string): string {
  if (!relativePath) return "";
  if (relativePath.startsWith("/")) return relativePath;
  return `${OPS_API_BASE}/api/v1/ops/o2-assets/${relativePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
}

export function excelDownloadUrl(): string {
  return `${OPS_API_BASE}/api/v1/ops/exports/report.xlsx`;
}

export function fetchOpsHealth() {
  return opsReq<OpsHealth>("/api/v1/ops/health");
}

export function fetchOpsTickets(params?: {
  source?: string;
  rule_id?: string;
  status?: string;
  is_simulated?: string;
  q?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.source && params.source !== "all") sp.set("source", params.source);
  if (params?.rule_id && params.rule_id !== "all") sp.set("rule_id", params.rule_id);
  if (params?.status && params.status !== "all") sp.set("status", params.status);
  if (params?.is_simulated && params.is_simulated !== "all") sp.set("is_simulated", params.is_simulated);
  if (params?.q) sp.set("q", params.q);
  const qs = sp.toString();
  return opsReq<{ total: number; tickets: OpsTicketSummary[] }>(`/api/v1/ops/tickets${qs ? `?${qs}` : ""}`);
}

export function fetchTicketDetail(ticketId: string) {
  return opsReq<OpsTicketDetail>(`/api/v1/ops/tickets/${encodeURIComponent(ticketId)}`);
}

export function patchTicket(ticketId: string, body: Record<string, unknown>) {
  return opsReq<OpsTicketDetail>(`/api/v1/ops/tickets/${encodeURIComponent(ticketId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function runTriage(ticketId: string, mode: "auto" | "template" | "model" = "auto", eventKey?: string) {
  return opsReq<{ skill_result: Record<string, unknown>; detail: OpsTicketDetail }>(
    `/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/triage`,
    { method: "POST", body: JSON.stringify({ mode, ...(eventKey ? { event_key: eventKey } : {}) }) },
  );
}

export function rerunO2Rule(ticketId: string, eventKey?: string) {
  return opsReq<{
    run_id: string;
    supported: boolean;
    ocr_cache_scope: string;
    evaluation: Record<string, unknown>;
    detail: OpsTicketDetail;
  }>(`/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/rerun-rule`, {
    method: "POST",
    body: JSON.stringify(eventKey ? { event_key: eventKey } : {}),
  });
}

export function requestSupplement(
  ticketId: string,
  body: { requested_items: string[]; guidance_text: string; is_scenario_drill?: boolean; event_key?: string },
) {
  return opsReq<{ supplement_id: string; detail: OpsTicketDetail }>(
    `/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/supplement`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function submitRereview(
  ticketId: string,
  body: {
    submitted_sku_id: string;
    supplement_ocr_text?: string;
    face?: string;
    confidence?: number;
    updated_declared_model?: string;
    note?: string;
    is_scenario_drill?: boolean;
    event_key?: string;
  },
) {
  return opsReq<{
    blocked: boolean;
    block_reason?: string;
    run_id?: string;
    diff?: Record<string, unknown>;
    detail: OpsTicketDetail;
  }>(`/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/rereview`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function submitHumanOverride(
  ticketId: string,
  body: { new_verdict: string; reason: string; operator?: string; evidence_ids?: string[]; event_key?: string },
) {
  return opsReq<{ override_id: string; detail: OpsTicketDetail }>(
    `/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/override`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function exportFailureCandidate(ticketId: string) {
  return opsReq<Record<string, unknown>>(
    `/api/v1/ops/tickets/${encodeURIComponent(ticketId)}/export-candidate`,
  );
}

export function fetchOpsCoverage() {
  return opsReq<{ total: number; rows: Array<Record<string, unknown>> }>("/api/v1/ops/coverage");
}

export function fetchOpsRequirements() {
  return opsReq<{ total: number; requirements: OpsRequirement[] }>("/api/v1/ops/requirements");
}

export function createRequirement(body: Record<string, unknown>) {
  return opsReq<{ req_id: string }>("/api/v1/ops/requirements", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function linkTicketsToRequirement(reqId: string, ticketIds: string[]) {
  return opsReq<{ ok: boolean }>(`/api/v1/ops/requirements/${encodeURIComponent(reqId)}/link-tickets`, {
    method: "POST",
    body: JSON.stringify({ ticket_ids: ticketIds }),
  });
}

export function patchRequirement(reqId: string, body: Record<string, unknown>) {
  return opsReq<OpsRequirement>(`/api/v1/ops/requirements/${encodeURIComponent(reqId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function fetchOpsFaqs() {
  return opsReq<{ total: number; faqs: OpsFaq[] }>("/api/v1/ops/faqs");
}

export function createFaq(body: Record<string, unknown>) {
  return opsReq<OpsFaq>("/api/v1/ops/faqs", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function approveFaq(faqId: string, approvedBy = "人工审批", eventKey?: string) {
  return opsReq<OpsFaq>(`/api/v1/ops/faqs/${encodeURIComponent(faqId)}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "approve", approved_by: approvedBy, ...(eventKey ? { event_key: eventKey } : {}) }),
  });
}

export function fetchOpsAnalytics(params?: { source?: string; excludeSimulated?: boolean; week?: string }) {
  const sp = new URLSearchParams();
  if (params?.source && params.source !== "all") sp.set("source", params.source);
  if (params?.excludeSimulated) sp.set("exclude_simulated", "1");
  if (params?.week && params.week !== "all") sp.set("week", params.week);
  const qs = sp.toString();
  return opsReq<OpsAnalyticsBundle>(`/api/v1/ops/analytics${qs ? `?${qs}` : ""}`);
}

export function generateWeeklyReport(body: {
  source?: string;
  exclude_simulated?: boolean;
  week?: string;
  mode?: "template" | "model";
}) {
  return opsReq<{
    skill_run_id: string;
    execution_mode: string;
    latency_ms: number;
    output: {
      markdown: string;
      scope_label: string;
      period_label: string;
      fallback_reason: string;
      all_numbers_verified: boolean;
      metric_back_checks: Array<{
        metric_id: string;
        label: string;
        sql_value: number | null;
        denominator: number;
        verified_against_sql: boolean;
      }>;
    };
  }>("/api/v1/ops/skills/weekly-report", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchKernelCases() {
  return opsReq<{ available: boolean; harness_api_url: string; cases: CaseEntry[]; error?: string }>(
    "/api/v1/ops/kernel/cases",
  );
}

export function runKernelAndLinkTicket(body: {
  case_id: string;
  rule_version: "v1.0" | "v2.0";
  merchant_question?: string;
  event_key?: string;
}) {
  return opsReq<{ ticket_id: string; run_id: string; case_key: string; detail: OpsTicketDetail }>(
    "/api/v1/ops/kernel/run-and-link",
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function linkExistingKernelRun(body: {
  audit_request: AuditRequest;
  audit_response: AuditResponse;
  merchant_question?: string;
}) {
  return opsReq<{ ticket_id: string; run_id: string; case_key: string }>("/api/v1/ops/kernel/link-existing", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchOpsRuns(source = "all") {
  const qs = source !== "all" ? `?source=${encodeURIComponent(source)}` : "";
  return opsReq<{ total: number; runs: OpsAuditRun[] }>(`/api/v1/ops/runs${qs}`);
}

export function lookupRunById(runId: string) {
  return opsReq<OpsRunLookup>(`/api/v1/ops/runs/${encodeURIComponent(runId)}`);
}
