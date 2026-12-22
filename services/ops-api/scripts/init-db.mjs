#!/usr/bin/env node
import { openOpsDb } from "../src/db.mjs";
import { importInitialData } from "../src/importer.mjs";

const { db, dbPath } = openOpsDb();
try {
  const report = importInitialData(db);
  const counts = {
    sources: db.prepare("SELECT COUNT(*) AS c FROM sources").get().c,
    rules_catalog: db.prepare("SELECT COUNT(*) AS c FROM rules_catalog").get().c,
    audit_cases: db.prepare("SELECT COUNT(*) AS c FROM audit_cases").get().c,
    case_submissions: db.prepare("SELECT COUNT(*) AS c FROM case_submissions").get().c,
    audit_runs: db.prepare("SELECT COUNT(*) AS c FROM audit_runs").get().c,
    evidence_items: db.prepare("SELECT COUNT(*) AS c FROM evidence_items").get().c,
    tickets: db.prepare("SELECT COUNT(*) AS c FROM tickets").get().c,
    requirements: db.prepare("SELECT COUNT(*) AS c FROM requirements").get().c,
    faqs: db.prepare("SELECT COUNT(*) AS c FROM faqs").get().c,
    sim_sku_economics: db.prepare("SELECT COUNT(*) AS c FROM sim_sku_economics").get().c,
  };
  console.log(JSON.stringify({ ok: true, dbPath, report, counts }, null, 2));
} finally {
  db.close();
}
