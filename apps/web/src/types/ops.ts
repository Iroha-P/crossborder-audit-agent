export interface OpsHealth {
  status: string;
  service: string;
  version: string;
  db_initialized: boolean;
  harness_api_url: string;
  llm_configured: boolean;
  llm_model: string | null;
  counts: {
    cases: number;
    runs: number;
    tickets: number;
    requirements: number;
    faqs: number;
  };
}

export interface OpsEvidenceItem {
  evidence_id: string;
  run_id: string;
  case_key: string;
  submission_version: number;
  material_id: string;
  relative_path: string;
  page_index: number;
  role: string;
  face: string | null;
  sku_id: string | null;
  binding: "MATCHED" | "UNVERIFIED" | "CONFLICT";
  bbox: [number, number, number, number];
  quote: string;
  confidence: number;
  clarity_score: number;
  is_legible: number;
  evidence_origin?: "ocr_cached" | "harness_live_anchor" | "manual_scenario_drill";
}

export interface OpsSubmission {
  submission_id: string;
  case_key: string;
  submission_version: number;
  submission_type: "initial" | "supplement" | "scenario_drill";
  is_scenario_drill: number;
  note: string;
  materials: Array<{
    material_id?: string;
    file_id?: string;
    role?: string;
    material_type?: string;
    relative_path?: string;
    file_url?: string;
    page_index?: number;
  }>;
  ocr: Record<string, Array<{ bbox: number[]; confidence: number; text: string }>>;
  created_by: string;
  created_at: string;
}

export interface OpsAuditRun {
  run_id: string;
  has_original_run_id: number;
  case_key: string;
  submission_version: number;
  source: string;
  raw_case_id: string;
  rule_namespace: string;
  rule_id: string;
  rule_version: string;
  execution_mode: string;
  is_scenario_drill?: number;
  execution_status: "ok" | "unsupported" | "error";
  verdict: string | null;
  summary: string;
  ocr_cache_scope: string | null;
  model_name: string | null;
  latency_ms: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  raw_payload?: Record<string, unknown>;
  evidence_items?: OpsEvidenceItem[];
  evidence_count?: number;
  override_count?: number;
  linked_ticket_id?: string | null;
  created_at: string;
}

export interface OpsTicketSummary {
  ticket_id: string;
  case_key: string;
  run_id: string;
  submission_version: number;
  source: string;
  group_id: string;
  merchant_alias: string;
  is_simulated: number;
  ticket_type: string;
  scenario_tag: string;
  priority: "P0_URGENT" | "P1_HIGH" | "P2_MEDIUM" | "P3_LOW";
  priority_reason: string;
  status: "new" | "triaged" | "awaiting_supplement" | "pending_review" | "replied" | "closed";
  reopen_count: number;
  merchant_question: string;
  issue_category: string;
  root_cause_hypothesis: string;
  current_verdict: string | null;
  draft_reply: string;
  draft_source: string | null;
  draft_edited: number;
  draft_adopted: number;
  final_reply: string;
  assigned_to: string;
  expected_action: string;
  first_response_ms: number | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  raw_case_id?: string;
  sample_id?: string | null;
  sku_id?: string;
  rule_namespace?: string;
  rule_id?: string;
  rule_version?: string;
  case_title?: string;
  category?: string;
  is_supported?: number;
  latest_submission_version?: number;
  execution_mode?: string;
  is_scenario_drill?: number;
  execution_status?: "ok" | "unsupported" | "error";
  run_verdict?: string | null;
  has_original_run_id?: number;
  evidence_count?: number;
  override_count?: number;
  supplement_count?: number;
}

export interface OpsOverride {
  override_id: string;
  ticket_id: string;
  run_id: string;
  submission_version: number;
  old_verdict: string | null;
  new_verdict: string;
  reason: string;
  operator: string;
  evidence_ids: string[];
  created_at: string;
}

export interface OpsSupplement {
  supplement_id: string;
  ticket_id: string;
  case_key: string;
  from_submission_version: number;
  to_submission_version: number | null;
  requested_items: string[];
  guidance_text: string;
  status: "requested" | "submitted" | "blocked_cross_sku" | "rereviewed";
  is_scenario_drill: number;
  submitted_sku_id: string | null;
  block_reason: string | null;
  created_by: string;
  created_at: string;
  resolved_at: string | null;
}

export interface OpsSkillRun {
  skill_run_id: string;
  skill_name: "ticket_triage" | "weekly_report";
  ticket_id: string | null;
  execution_mode: "template_fallback" | "model_live";
  model_name: string | null;
  skill_version: string;
  status: "ok" | "vetoed_to_human" | "error";
  latency_ms: number;
  citation_check_passed: number;
  veto_reason: string | null;
  output: Record<string, unknown>;
  created_at: string;
}

export interface OpsRequirement {
  req_id: string;
  title: string;
  problem_statement: string;
  priority: "P0" | "P1" | "P2";
  priority_basis: string;
  owner: string;
  status: string;
  acceptance_criteria: string;
  ui_guidance_preview: string;
  experiment_design: Record<string, unknown>;
  is_simulated_ranking: number;
  created_at: string;
  updated_at: string;
  linked_tickets?: Array<{
    ticket_id: string;
    issue_category: string;
    status: string;
    current_verdict: string | null;
    merchant_alias: string;
    is_simulated: number;
    rule_id: string;
  }>;
  linked_faqs?: Array<{ faq_id: string; title: string; status: string; version: number }>;
}

export interface OpsFaq {
  faq_id: string;
  title: string;
  rule_namespace: string;
  rule_id: string;
  rule_version: string;
  scope: string;
  exceptions: string;
  evidence_basis: string;
  answer_markdown: string;
  status: "draft" | "approved" | "archived";
  version: number;
  approved_by: string | null;
  approved_at: string | null;
  linked_req_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface OpsTicketDetail {
  ticket: OpsTicketSummary;
  bound_run: OpsAuditRun | null;
  audit_case: {
    case_key: string;
    source: string;
    group_id: string;
    raw_case_id: string;
    sample_id: string | null;
    sku_id: string;
    rule_namespace: string;
    rule_id: string;
    rule_version: string;
    title: string;
    category: string;
    market: string;
    review_date: string | null;
    declaration: Record<string, unknown>;
    is_supported: number;
    latest_submission_version: number;
  };
  rule: {
    rule_key: string;
    rule_namespace: string;
    rule_id: string;
    rule_version: string;
    title: string;
    rule_family: string;
    category_scope: string;
    is_supported: number;
    rule_text: string;
    source_type: string;
  } | null;
  submissions: OpsSubmission[];
  runs: OpsAuditRun[];
  overrides: OpsOverride[];
  supplements: OpsSupplement[];
  skill_runs: OpsSkillRun[];
  linked_requirements: OpsRequirement[];
  related_faqs: OpsFaq[];
  events: Array<{
    event_id: string;
    event_type: string;
    actor: string;
    duration_ms: number | null;
    payload: Record<string, unknown>;
    created_at: string;
  }>;
}

export interface OpsKpiCard {
  metric_id: string;
  label: string;
  value: number | null;
  display_value: string;
  numerator: number;
  denominator: number;
  missing_count: number;
  period: string;
  note: string;
  drilldown_key: string;
  drilldown_rows: Array<Record<string, unknown>>;
}

export interface OpsAnalyticsBundle {
  filters: { source: string; excludeSimulated: boolean; week: string };
  period_label: string;
  available_weeks: string[];
  data_split_summary?: {
    real_non_sim: {
      total_tickets: number;
      open_tickets: number;
      drafted_tickets: number;
      adopted_tickets: number;
      reopened_tickets: number;
      draft_adoption_rate_pct: number | null;
      reopen_rate_pct: number | null;
    };
    controlled_sim: {
      total_tickets: number;
      open_tickets: number;
      drafted_tickets: number;
      adopted_tickets: number;
      reopened_tickets: number;
      draft_adoption_rate_pct: number | null;
      reopen_rate_pct: number | null;
    };
    harness_live_runs?: number;
    scenario_drill_runs: number;
    o2_baseline_units: number;
    o2_baseline_supported_ok: number;
  };
  kpi_cards: OpsKpiCard[];
  scoped_dedup_ranking: Array<Record<string, unknown>>;
  scoped_ticket_count: number;
  standalone_sql: Record<
    string,
    {
      id: string;
      title: string;
      file: string;
      sql: string;
      row_count: number;
      rows: Array<Record<string, unknown>>;
    }
  >;
  esci_summary: {
    available: boolean;
    counts?: {
      total_rows: number;
      distinct_products_with_percent_bullet: number;
    };
    unique_percent_texts?: number;
    results?: { numeric_match: number; review_difference: number; no_complete_line: number };
    difference_breakdown?: { color_or_variant: number; category: number; garment_part: number; needs_more_evidence: number };
    boundary_notice?: string;
    listings_route?: string;
  };
}

export interface OpsRunLookup {
  immutable_notice: string;
  run: OpsAuditRun;
  audit_case: Record<string, unknown> | null;
  evidence_items: OpsEvidenceItem[];
  linked_tickets: Array<Record<string, unknown>>;
  human_overrides: OpsOverride[];
}
