-- EGAgent v7.1 Local Operations SQLite Schema (Node 24 node:sqlite)
-- Enforces foreign keys, immutable submission/run records, source isolation, and idempotent event keys.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS sources (
  source_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 0 CHECK (is_simulated IN (0, 1)),
  description TEXT NOT NULL,
  limitations TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rules_catalog (
  rule_key TEXT PRIMARY KEY, -- e.g. 'o2/R010@3.0', 'o2/B001@3.0', 'harness/B001@v2.0'
  rule_namespace TEXT NOT NULL, -- 'o2' | 'harness'
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  title TEXT NOT NULL,
  rule_family TEXT NOT NULL,
  category_scope TEXT NOT NULL,
  is_supported INTEGER NOT NULL DEFAULT 0 CHECK (is_supported IN (0, 1)),
  rule_text TEXT NOT NULL,
  source_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (rule_namespace, rule_id, rule_version)
);

CREATE TABLE IF NOT EXISTS audit_cases (
  case_key TEXT PRIMARY KEY, -- e.g. 'o2:u724a...' or 'harness:CASE-001'
  source TEXT NOT NULL REFERENCES sources(source_id),
  group_id TEXT NOT NULL,
  raw_case_id TEXT NOT NULL,
  sample_id TEXT,
  sku_id TEXT NOT NULL,
  rule_namespace TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  market TEXT NOT NULL,
  review_date TEXT,
  declaration_json TEXT NOT NULL,
  is_supported INTEGER NOT NULL DEFAULT 0 CHECK (is_supported IN (0, 1)),
  latest_submission_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_submissions (
  submission_id TEXT PRIMARY KEY,
  case_key TEXT NOT NULL REFERENCES audit_cases(case_key) ON DELETE RESTRICT,
  submission_version INTEGER NOT NULL CHECK (submission_version >= 1),
  submission_type TEXT NOT NULL CHECK (submission_type IN ('initial', 'supplement', 'scenario_drill')),
  is_scenario_drill INTEGER NOT NULL DEFAULT 0 CHECK (is_scenario_drill IN (0, 1)),
  origin_ticket_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  materials_json TEXT NOT NULL,
  ocr_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (case_key, submission_version)
);

CREATE TABLE IF NOT EXISTS audit_runs (
  run_id TEXT PRIMARY KEY,
  has_original_run_id INTEGER NOT NULL DEFAULT 0 CHECK (has_original_run_id IN (0, 1)),
  case_key TEXT NOT NULL REFERENCES audit_cases(case_key) ON DELETE RESTRICT,
  submission_version INTEGER NOT NULL CHECK (submission_version >= 1),
  origin_ticket_id TEXT,
  source TEXT NOT NULL REFERENCES sources(source_id),
  raw_case_id TEXT NOT NULL,
  rule_namespace TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  execution_mode TEXT NOT NULL CHECK (execution_mode IN (
    'o2_offline_replay',
    'o2_live_deterministic',
    'pi_harness_live',
    'scenario_drill_sim',
    'template_fallback',
    'model_live'
  )),
  is_scenario_drill INTEGER NOT NULL DEFAULT 0 CHECK (is_scenario_drill IN (0, 1)),
  execution_status TEXT NOT NULL CHECK (execution_status IN ('ok', 'unsupported', 'error')),
  verdict TEXT CHECK (verdict IN ('pass', 'reject', 'ambiguous', 'PASS', 'REJECT', 'UNCERTAIN') OR verdict IS NULL),
  summary TEXT NOT NULL,
  ocr_cache_scope TEXT,
  model_name TEXT,
  latency_ms INTEGER,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  raw_payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (case_key, submission_version) REFERENCES case_submissions(case_key, submission_version)
);

CREATE TABLE IF NOT EXISTS evidence_items (
  evidence_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES audit_runs(run_id) ON DELETE RESTRICT,
  case_key TEXT NOT NULL REFERENCES audit_cases(case_key) ON DELETE RESTRICT,
  submission_version INTEGER NOT NULL CHECK (submission_version >= 1),
  material_id TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  page_index INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL,
  face TEXT,
  sku_id TEXT,
  binding TEXT NOT NULL DEFAULT 'MATCHED' CHECK (binding IN ('MATCHED', 'UNVERIFIED', 'CONFLICT')),
  bbox_json TEXT NOT NULL,
  quote TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0,
  clarity_score REAL NOT NULL DEFAULT 1,
  is_legible INTEGER NOT NULL DEFAULT 1 CHECK (is_legible IN (0, 1)),
  evidence_origin TEXT NOT NULL DEFAULT 'ocr_cached' CHECK (evidence_origin IN (
    'ocr_cached',
    'harness_live_anchor',
    'manual_scenario_drill'
  ))
);

CREATE TABLE IF NOT EXISTS tickets (
  ticket_id TEXT PRIMARY KEY,
  case_key TEXT NOT NULL REFERENCES audit_cases(case_key) ON DELETE RESTRICT,
  run_id TEXT NOT NULL REFERENCES audit_runs(run_id) ON DELETE RESTRICT,
  submission_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL REFERENCES sources(source_id),
  group_id TEXT NOT NULL,
  merchant_alias TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 1 CHECK (is_simulated IN (0, 1)),
  ticket_type TEXT NOT NULL CHECK (ticket_type IN (
    'consultation',
    'appeal',
    'supplement',
    'kernel_escalation',
    'adversarial'
  )),
  scenario_tag TEXT NOT NULL DEFAULT 'general',
  priority TEXT NOT NULL CHECK (priority IN ('P0_URGENT', 'P1_HIGH', 'P2_MEDIUM', 'P3_LOW')),
  priority_reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN (
    'new',
    'triaged',
    'awaiting_supplement',
    'pending_review',
    'replied',
    'closed'
  )),
  reopen_count INTEGER NOT NULL DEFAULT 0 CHECK (reopen_count >= 0),
  merchant_question TEXT NOT NULL,
  issue_category TEXT NOT NULL DEFAULT '待分诊',
  root_cause_hypothesis TEXT NOT NULL DEFAULT '',
  current_verdict TEXT,
  draft_reply TEXT NOT NULL DEFAULT '',
  draft_source TEXT CHECK (draft_source IN ('template_fallback', 'model_live', 'human_edited') OR draft_source IS NULL),
  draft_edited INTEGER NOT NULL DEFAULT 0 CHECK (draft_edited IN (0, 1)),
  draft_adopted INTEGER NOT NULL DEFAULT 0 CHECK (draft_adopted IN (0, 1)),
  final_reply TEXT NOT NULL DEFAULT '',
  assigned_to TEXT NOT NULL DEFAULT '运营值班',
  expected_action TEXT NOT NULL DEFAULT '',
  first_response_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS ticket_overrides (
  override_id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(ticket_id) ON DELETE RESTRICT,
  run_id TEXT NOT NULL REFERENCES audit_runs(run_id) ON DELETE RESTRICT,
  submission_version INTEGER NOT NULL,
  old_verdict TEXT,
  new_verdict TEXT NOT NULL CHECK (new_verdict IN ('pass', 'reject', 'ambiguous', 'PASS', 'REJECT', 'UNCERTAIN')),
  reason TEXT NOT NULL,
  operator TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS supplement_requests (
  supplement_id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(ticket_id) ON DELETE RESTRICT,
  case_key TEXT NOT NULL REFERENCES audit_cases(case_key) ON DELETE RESTRICT,
  from_submission_version INTEGER NOT NULL,
  to_submission_version INTEGER,
  requested_items_json TEXT NOT NULL,
  guidance_text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested', 'submitted', 'blocked_cross_sku', 'rereviewed')),
  is_scenario_drill INTEGER NOT NULL DEFAULT 1 CHECK (is_scenario_drill IN (0, 1)),
  submitted_sku_id TEXT,
  block_reason TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS requirements (
  req_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  problem_statement TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('P0', 'P1', 'P2')),
  priority_basis TEXT NOT NULL,
  owner TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'reviewing', 'planned', 'in_progress', 'verifying', 'done')),
  acceptance_criteria TEXT NOT NULL,
  ui_guidance_preview TEXT NOT NULL,
  experiment_design_json TEXT NOT NULL DEFAULT '{}',
  is_simulated_ranking INTEGER NOT NULL DEFAULT 1 CHECK (is_simulated_ranking IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requirement_tickets (
  req_id TEXT NOT NULL REFERENCES requirements(req_id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES tickets(ticket_id) ON DELETE CASCADE,
  linked_by TEXT NOT NULL DEFAULT 'ops_user',
  linked_at TEXT NOT NULL,
  PRIMARY KEY (req_id, ticket_id)
);

CREATE TABLE IF NOT EXISTS faqs (
  faq_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  rule_namespace TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  scope TEXT NOT NULL,
  exceptions TEXT NOT NULL,
  evidence_basis TEXT NOT NULL,
  answer_markdown TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  approved_by TEXT,
  approved_at TEXT,
  linked_req_id TEXT REFERENCES requirements(req_id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skill_runs (
  skill_run_id TEXT PRIMARY KEY,
  skill_name TEXT NOT NULL CHECK (skill_name IN ('ticket_triage', 'weekly_report')),
  ticket_id TEXT REFERENCES tickets(ticket_id) ON DELETE SET NULL,
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('template_fallback', 'model_live')),
  model_name TEXT,
  skill_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'vetoed_to_human', 'error')),
  latency_ms INTEGER NOT NULL DEFAULT 0,
  input_summary_json TEXT NOT NULL,
  output_json TEXT NOT NULL,
  citation_check_passed INTEGER NOT NULL DEFAULT 1 CHECK (citation_check_passed IN (0, 1)),
  veto_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_events (
  event_id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  is_demo_account INTEGER NOT NULL DEFAULT 1 CHECK (is_demo_account IN (0, 1)),
  ticket_id TEXT REFERENCES tickets(ticket_id) ON DELETE SET NULL,
  case_key TEXT REFERENCES audit_cases(case_key) ON DELETE SET NULL,
  run_id TEXT REFERENCES audit_runs(run_id) ON DELETE SET NULL,
  duration_ms INTEGER,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sim_sku_economics (
  sku_code TEXT PRIMARY KEY,
  style_name TEXT NOT NULL,
  size TEXT NOT NULL,
  channel TEXT NOT NULL,
  currency TEXT NOT NULL,
  stock_qty INTEGER,
  retail_price REAL,
  purchase_cost REAL,
  logistics_cost REAL,
  platform_fee_rate REAL,
  other_cost REAL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  event_key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_cases_source_rule ON audit_cases(source, rule_namespace, rule_id, rule_version);
CREATE INDEX IF NOT EXISTS idx_audit_runs_case ON audit_runs(case_key, submission_version, created_at);
CREATE INDEX IF NOT EXISTS idx_evidence_run ON evidence_items(run_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status_source ON tickets(status, source, is_simulated);
CREATE INDEX IF NOT EXISTS idx_tickets_group ON tickets(group_id);
CREATE INDEX IF NOT EXISTS idx_ops_events_type_time ON ops_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_skill_runs_ticket ON skill_runs(ticket_id, created_at);
