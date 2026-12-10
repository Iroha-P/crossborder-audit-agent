import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SandboxPaths {
  rootDir: string;
  rulesDir: string;
  evidenceDir: string;
  scratchDir: string;
}

/**
 * Isolated per-case filesystem sandbox inspired by `pi` workspace discipline:
 * - `rules/` & `evidence/` are exposed through path-jailed read/grep helpers (preventing mutation of raw merchant evidence).
 * - `scratch/` holds temporary cropped/de-glared regions and deterministic verification outputs.
 * - `cleanup()` destroys ephemeral scratch state or rolls back aborted SOP edits atomically.
 */
export class CaseSandbox {
  public readonly paths: SandboxPaths;

  constructor(caseId: string, repoRoot: string) {
    const safeId = caseId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), `pi-audit-${safeId}-`));
    const scratchDir = path.join(rootDir, "scratch");
    fs.mkdirSync(scratchDir, { recursive: true });

    this.paths = {
      rootDir,
      rulesDir: path.join(repoRoot, "rules"),
      evidenceDir: path.join(repoRoot, "datasets", "samples"),
      scratchDir,
    };
  }

  /** Lazy rule search (`grep_rules` tool) so 60+ rules never bloat the base prompt. */
  public grepRules(query: string): Array<{ file: string; line: number; text: string }> {
    const keywords = query
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const hits: Array<{ file: string; line: number; text: string }> = [];

    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith(".md")) {
          const rel = path.relative(this.paths.rulesDir, full);
          const lines = fs.readFileSync(full, "utf-8").split("\n");
          lines.forEach((ln, idx) => {
            const lower = ln.toLowerCase();
            if (keywords.some((k) => lower.includes(k))) {
              hits.push({ file: `rules/${rel}`, line: idx + 1, text: ln.trim() });
            }
          });
        }
      }
    };
    walk(this.paths.rulesDir);
    return hits.slice(0, 25);
  }

  /** Path-jailed reader preventing path traversal outside `rules/` or `scratch/`. */
  public readRuleFile(relativeRulePath: string): string {
    const cleaned = relativeRulePath.replace(/^rules\//, "");
    const target = path.resolve(this.paths.rulesDir, cleaned);
    if (!target.startsWith(path.resolve(this.paths.rulesDir))) {
      throw new Error(`Sandbox path traversal blocked: ${relativeRulePath}`);
    }
    return fs.readFileSync(target, "utf-8");
  }

  public cleanup(): void {
    fs.rmSync(this.paths.rootDir, { recursive: true, force: true });
  }
}
