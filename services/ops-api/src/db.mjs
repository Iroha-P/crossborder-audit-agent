import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const OPS_API_ROOT = path.resolve(__dirname, "..");
export const REPO_ROOT = path.resolve(OPS_API_ROOT, "../..");
export const DEFAULT_DB_PATH = path.join(REPO_ROOT, "tmp", "ops-v71", "ops.sqlite");

export function resolveDbPath(customPath) {
  const raw = customPath || process.env.OPS_DB_PATH || DEFAULT_DB_PATH;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

export function openOpsDb(customPath) {
  const dbPath = resolveDbPath(customPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  const schemaSql = fs.readFileSync(path.join(OPS_API_ROOT, "sql", "schema.sql"), "utf8");
  db.exec(schemaSql);
  // Safe additive migration for pre-existing local DBs created before v7.1.1
  const ensureColumn = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  };
  ensureColumn("case_submissions", "origin_ticket_id", "TEXT");
  ensureColumn("audit_runs", "origin_ticket_id", "TEXT");
  ensureColumn("audit_runs", "is_scenario_drill", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("evidence_items", "evidence_origin", "TEXT NOT NULL DEFAULT 'ocr_cached'");
  return { db, dbPath };
}

export function withTransaction(db, fn) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn();
    db.exec("COMMIT;");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function safeJsonParse(text, fallback = null) {
  if (typeof text !== "string" || !text.trim()) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function logOpsEvent(db, {
  event_key,
  event_type,
  actor = "ops_demo",
  is_demo_account = 1,
  ticket_id = null,
  case_key = null,
  run_id = null,
  duration_ms = null,
  payload = {},
  created_at = nowIso(),
}) {
  const key = event_key || `${event_type}:${randomUUID()}`;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO ops_events (
      event_id, event_key, event_type, actor, is_demo_account,
      ticket_id, case_key, run_id, duration_ms, payload_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    `evt_${randomUUID().slice(0, 12)}`,
    key,
    event_type,
    actor,
    is_demo_account ? 1 : 0,
    ticket_id,
    case_key,
    run_id,
    typeof duration_ms === "number" && Number.isFinite(duration_ms) ? Math.round(duration_ms) : null,
    JSON.stringify(payload ?? {}),
    created_at,
  );
  return { inserted: info.changes > 0, event_key: key };
}
