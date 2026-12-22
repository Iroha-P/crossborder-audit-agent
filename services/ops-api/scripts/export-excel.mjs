#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { openOpsDb, REPO_ROOT } from "../src/db.mjs";
import { buildOpsExcelWorkbook } from "../src/excel.mjs";

const outPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(REPO_ROOT, "tmp", "ops-v71", "egagent_ops_report.xlsx");

const { db, dbPath } = openOpsDb();
try {
  const wb = buildOpsExcelWorkbook(db);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, wb.buffer);
  console.log(
    JSON.stringify(
      {
        ok: true,
        dbPath,
        outPath,
        bytes: wb.buffer.length,
        sheets: wb.sheet_names,
        ticket_rows: wb.ticket_rows,
        sku_rows: wb.sku_rows,
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
}
