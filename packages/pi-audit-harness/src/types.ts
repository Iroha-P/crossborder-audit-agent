import type { EvidenceAnchor, RuleResultCandidate } from "./hooks/stopGateHook.js";

export type Verdict = RuleResultCandidate["verdict"];
export type RuleVersion = "v1.0" | "v2.0";
export type BBox = EvidenceAnchor["bbox"];

export interface AuditMaterial {
  file_id: string;
  material_type: EvidenceAnchor["material_type"];
  file_name: string;
  file_url: string;
  mime_type: string;
  page_count?: number;
}

export interface AuditRequestPayload {
  case_id: string;
  rule_version: RuleVersion;
  declaration: {
    sku_id: string;
    title: string;
    category: "APPAREL" | "KIDS_TOYS_APPAREL" | "SMALL_APPLIANCE" | "COSMETICS";
    target_market: "US" | "EU" | "GLOBAL";
    target_audience: "ADULT" | "CHILDREN_UNDER_12" | "INFANT_UNDER_3";
    declared_attributes: Record<string, string>;
  };
  materials: AuditMaterial[];
}

export interface VisualRegion {
  file_id: string;
  page: number;
  bbox: BBox;
  crop_url?: string;
  post_crop_clarity: number;
  is_legible: boolean;
}

export interface AgentTraceStep {
  step_order: number;
  agent_name: string;
  action_type: "RULE_GREP" | "OCR_SCAN" | "VISUAL_CROP_ZOOM" | "SANDBOX_CHECK" | "COMPACTION_HOOK" | "STOP_GATE_HOOK";
  tool_or_kb_name: string;
  summary: string;
  latency_ms: number;
  status: "SUCCESS" | "WARNING" | "VETO_RETRY";
  visual_region?: VisualRegion;
  estimated_visual_tokens_saved?: number;
}

export interface AuditResponse {
  audit_run_id: string;
  case_id: string;
  rule_version: RuleVersion;
  overall_verdict: Verdict;
  summary: string;
  total_latency_ms: number;
  execution_source: "PI_HARNESS_SANDBOX";
  agent_trace: AgentTraceStep[];
  rule_results: RuleResultCandidate[];
}

export interface TextBlock extends EvidenceAnchor {
  block_id: string;
  clarity_score: number;
  is_legible: boolean;
}
export interface PageScan {
  page: number;
  bbox: BBox;
  clarity_score: number;
  is_legible: boolean;
  blocks: TextBlock[];
}
export interface ExtractedField {
  value: string;
  anchor: EvidenceAnchor;
}
export interface MaterialScan {
  file_id: string;
  material_type: AuditMaterial["material_type"];
  clarity_score: number;
  is_legible: boolean;
  pages: PageScan[];
  extracted_fields: Record<string, ExtractedField[]>;
}
export interface ScanResponse {
  case_id: string;
  materials: MaterialScan[];
}
export interface CropResult extends VisualRegion {
  recognized_text: string;
  source: "vision-worker" | "local-crop" | "sidecar";
  image?: Buffer;
}

export const FULL_IMAGE: BBox = [0, 0, 1, 1];
