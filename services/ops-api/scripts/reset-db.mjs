#!/usr/bin/env node
import fs from "node:fs";
import { openOpsDb, resolveDbPath } from "../src/db.mjs";
import { importInitialData } from "../src/importer.mjs";

const dbPath = resolveDbPath();
for (const suffix of ["", "-wal", "-shm"]) {
  const target = dbPath + suffix;
  if (fs.existsSync(target)) fs.unlinkSync(target);
}
const { db } = openOpsDb(dbPath);
try {
  const report = importInitialData(db);
  console.log(JSON.stringify({ ok: true, reset: true, dbPath, report }, null, 2));
} finally {
  db.close();
}
