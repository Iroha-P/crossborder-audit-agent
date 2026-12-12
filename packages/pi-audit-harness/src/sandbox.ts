import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type RuleOverlay = Readonly<Record<string, string>>;

export function sampleDirectory(caseId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(caseId)) throw new Error("Invalid case_id");
  return caseId.toLowerCase().replace(/-/g, "_");
}

export class CaseSandbox {
  readonly paths: { rootDir: string; rulesDir: string; evidenceDir: string; scratchDir: string };

  constructor(caseId: string, repoRoot: string, private readonly overlay: RuleOverlay = {}) {
    const directory = sampleDirectory(caseId);
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-audit-"));
    this.paths = {
      rootDir,
      rulesDir: path.join(rootDir, "rules"),
      evidenceDir: path.join(rootDir, "evidence"),
      scratchDir: path.join(rootDir, "scratch"),
    };
    try {
      fs.mkdirSync(this.paths.scratchDir, { mode: 0o700 });
      fs.symlinkSync(path.resolve(repoRoot, "rules"), this.paths.rulesDir, "dir");
      const samples = path.resolve(repoRoot, "datasets", "samples");
      const casePath = path.join(samples, directory);
      if (fs.existsSync(casePath)) {
        if (path.dirname(fs.realpathSync(casePath)) !== fs.realpathSync(samples)) {
          throw new Error("Case directory is outside samples");
        }
        fs.symlinkSync(casePath, this.paths.evidenceDir, "dir");
      } else {
        fs.mkdirSync(this.paths.evidenceDir, { mode: 0o500 });
      }
    } catch (error) {
      this.cleanup();
      throw error;
    }
  }

  grepRules(query: string): Array<{ file: string; line: number; text: string }> {
    const keywords = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const hits: Array<{ file: string; line: number; text: string }> = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (hits.length >= 25) return;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && entry.name.endsWith(".md")) {
          const file = "rules/" + path.relative(this.paths.rulesDir, full);
          this.readRuleFile(file).split("\n").forEach((line, index) => {
            if (hits.length < 25 && keywords.some(key => line.toLowerCase().includes(key))) {
              hits.push({ file, line: index + 1, text: line.trim() });
            }
          });
        }
      }
    };
    walk(this.paths.rulesDir);
    return hits;
  }

  readRuleFile(rulePath: string): string {
    const relative = rulePath.replace(/^rules\//, "");
    if (!relative.endsWith(".md")) throw new Error("Expected a Markdown rule path");
    const target = this.resolveWithin(this.paths.rulesDir, relative);
    const canonical = path.relative(fs.realpathSync(this.paths.rulesDir), target);
    return Object.hasOwn(this.overlay, canonical) ? this.overlay[canonical] : fs.readFileSync(target, "utf8");
  }

  readEvidenceJson<T>(fileName: string): T | undefined {
    if (!fs.existsSync(path.join(this.paths.evidenceDir, fileName))) return undefined;
    return JSON.parse(fs.readFileSync(this.resolveWithin(this.paths.evidenceDir, fileName), "utf8")) as T;
  }

  evidenceFile(fileName: string): string {
    return this.resolveWithin(this.paths.evidenceDir, fileName);
  }

  writeScratch(fileName: string, content: string | Buffer): void {
    if (path.basename(fileName) !== fileName || fileName === "." || fileName === "..") {
      throw new Error("Invalid scratch filename");
    }
    fs.writeFileSync(path.join(this.paths.scratchDir, fileName), content);
  }

  private resolveWithin(root: string, relative: string): string {
    const realRoot = fs.realpathSync(root);
    const resolved = fs.realpathSync(path.resolve(realRoot, relative));
    if (!resolved.startsWith(realRoot + path.sep) || !fs.statSync(resolved).isFile()) {
      throw new Error("Path is outside the sandbox mount");
    }
    return resolved;
  }

  cleanup(): void {
    fs.rmSync(this.paths.rootDir, { recursive: true, force: true });
  }
}
