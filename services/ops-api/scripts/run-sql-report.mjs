#!/usr/bin/env node
import { openOpsDb } from "../src/db.mjs";
import { runAllStandaloneSql, buildAnalyticsBundle } from "../src/reports.mjs";

const { db, dbPath } = openOpsDb();
try {
  const sqlResults = runAllStandaloneSql(db);
  const bundle = buildAnalyticsBundle(db);
  console.log(
    JSON.stringify(
      {
        ok: true,
        dbPath,
        period: bundle.period_label,
        kpi_summary: bundle.kpi_cards.map((k) => ({
          metric_id: k.metric_id,
          label: k.label,
          display_value: k.display_value,
          numerator: k.numerator,
          denominator: k.denominator,
          missing_count: k.missing_count,
        })),
        sql_files: Object.values(sqlResults).map((s) => ({
          id: s.id,
          file: s.file,
          row_count: s.row_count,
          sample_rows: s.rows.slice(0, 3),
        })),
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
}
