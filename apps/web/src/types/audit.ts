export type Verdict = "PASS" | "REJECT" | "UNCERTAIN";
export type MaterialType = "PACKAGE_IMG" | "ATTACHED_LABEL" | "CERTIFICATE";
export type RuleVersion = "v1.0" | "v2.0";

export interface ProductDeclaration {
  sku_id: string;
  title: string;
  category: "APPAREL" | "KIDS_TOYS_APPAREL" | "SMALL_APPLIANCE" | "COSMETICS";
  target_market: "US" | "EU" | "GLOBAL";
  target_audience: "ADULT" | "CHILDREN_UNDER_12" | "INFANT_UNDER_3";
  declared_attributes: Record<string, string>;
}

export interface AuditMaterial {
  file_id: string;
  material_type: MaterialType;
  file_name: string;
  file_url: string;
  mime_type: string;
  page_count?: number;
}

export interface EvidenceAnchor {
  file_id: string;
  material_type: MaterialType;
  page: number;
  bbox: [number, number, number, number];
  quote: string;
  confidence: number;
}

export interface RuleResult {
  rule_id: string;
  rule_version: string;
  rule_title: string;
  severity: "BLOCKER" | "MAJOR" | "ADVISORY";
  verdict: Verdict;
  reasoning: string;
  remediation_suggestion?: string;
  evidence_anchors: EvidenceAnchor[];
}

export interface AgentTraceStep {
  step_order: number;
  agent_name: string;
  action_type:
    | "RULE_GREP"
    | "OCR_SCAN"
    | "VISUAL_CROP_ZOOM"
    | "SANDBOX_CHECK"
    | "COMPACTION_HOOK"
    | "STOP_GATE_HOOK";
  tool_or_kb_name?: string;
  summary: string;
  latency_ms: number;
  status: "SUCCESS" | "WARNING" | "VETO_RETRY";
  visual_region?: VisualRegion;
  estimated_visual_tokens_saved?: number;
}

export interface AuditRequest {
  case_id: string;
  rule_version: RuleVersion;
  declaration: ProductDeclaration;
  materials: AuditMaterial[];
}

export interface AuditResponse {
  audit_run_id: string;
  case_id: string;
  rule_version: string;
  overall_verdict: Verdict;
  summary: string;
  total_latency_ms: number;
  execution_source:
    | "PI_HARNESS_SANDBOX"
    | "CLOUD_RUNTIME_ADAPTER"
    | "CONTRACT_MOCK";
  agent_trace: AgentTraceStep[];
  rule_results: RuleResult[];
}

export interface VersionMetrics {
  rule_version: string;
  total_cases: number;
  verdict_accuracy: number;
  evidence_hit_rate: number;
  uncertain_precision: number;
  avg_latency_ms: number;
}

export interface CaseDiffItem {
  case_id: string;
  title: string;
  expected_verdict_v1: Verdict;
  actual_verdict_v1: Verdict;
  expected_verdict_v2: Verdict;
  actual_verdict_v2: Verdict;
  change_category:
    | "UNCHANGED_CORRECT"
    | "EXPECTED_POLICY_SHIFT"
    | "IMPROVED_FIX"
    | "REGRESSION_FAILURE";
  evidence_matched: boolean;
  note?: string;
}

export interface EvalRunResponse {
  eval_id: string;
  timestamp: string;
  release_gate_passed: boolean;
  regression_count: number;
  baseline_metrics: VersionMetrics;
  candidate_metrics: VersionMetrics;
  case_diffs: CaseDiffItem[];
}

export interface CaseEntry {
  case_id: string;
  request: AuditRequest;
  expected_verdict_v1: Verdict;
  expected_verdict_v2: Verdict;
}

export interface CaseList {
  total: number;
  cases: CaseEntry[];
}

export interface VisualRegion {
  file_id: string;
  page: number;
  bbox: EvidenceAnchor["bbox"];
  post_crop_clarity: number;
  is_legible: boolean;
  crop_url?: string;
}

export type EngineMode = "mock" | "live";
export type SopScenario = "noisy" | "rollback" | "commit";

export interface SopProposal {
  targetRuleFile: string;
  reviewerFeedback: string;
  proposedMarkdownContent?: string;
}

export interface SopResult {
  committed: boolean;
  status: "REJECTED_NOISY_FEEDBACK" | "ROLLED_BACK_ON_REGRESSION" | "COMMITTED_ZERO_REGRESSION" | "STALE_PROPOSAL";
  critique_reason: string;
  regression_count: number;
  evaluation?: EvalRunResponse;
}
