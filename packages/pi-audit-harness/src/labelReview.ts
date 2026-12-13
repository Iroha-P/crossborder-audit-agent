import { scopeOf, guidance } from "./listingReview.js";
import { composition } from "./localChecks.js";
import { runStopGateHook, validBBox, type EvidenceAnchor, type RuleResultCandidate } from "./hooks/stopGateHook.js";
import type { Verdict } from "./types.js";

type Line = Pick<EvidenceAnchor, "quote" | "bbox" | "confidence"> & { clarity_score: number };
export interface LabelScan { source: "tesseract-eng"; width: number; height: number; blocks: Line[] }
export const fibers = ["cotton", "silk", "wool", "linen"];

// B001 v2.0, one material only. Never present a label match as whole-case approval.
export function reviewLabel(scan: LabelScan, fiber: string, proposed?: Verdict) {
  if (!fibers.includes(fiber)) throw new Error("Unsupported declaration");
  const lines = scan.blocks.filter(b => /%/.test(b.quote));
  const scope = scan.blocks.map(b=>scopeOf(b.quote)).find(Boolean);
  const orphan = scan.blocks.some(b=>!b.quote.includes("%") &&
    /\b(?:cotton|wool|linen|silk|polyester|elastane|spandex|nylon|viscose|rayon|acrylic|modal|cashmere|polyamide)\b/i.test(b.quote));
  const anchors: EvidenceAnchor[] = lines.map(({ quote, confidence, bbox }) =>
    ({ file_id: "upload", material_type: "ATTACHED_LABEL", page: 1, quote, confidence, bbox }));
  const amounts = new Map<string, number>();
  let legible = lines.length > 0 && !scope && !orphan;
  for (const line of lines) {
    // Only accept complete, unambiguous percentage/fiber pairs.
    const residue = line.quote.replace(/\b\d+(?:\.\d+)?\s*%\s*[a-z]+\b|\b[a-z]+\s+\d+(?:\.\d+)?\s*%/gi, "");
    if (/[^\s/,+]/.test(residue)) legible = false;
    const values = composition(line.quote);
    if (!validBBox(line.bbox) || !(line.confidence >= 0.65 && line.confidence <= 1) ||
        !(line.clarity_score >= 0.65 && line.clarity_score <= 1) ||
        values.size !== line.quote.split("%").length - 1) legible = false;
    for (const [name, value] of values) {
      if (amounts.has(name) || value <= 0 || value > 100) legible = false;
      amounts.set(name, value);
    }
  }
  const total = [...amounts.values()].reduce((a, b) => a + b, 0);
  const verdict: Verdict = !legible || Math.abs(total - 100) > 1e-6 ? "UNCERTAIN" :
    amounts.get(fiber) === 100 ? "PASS" : "REJECT";
  const reason = scope ? guidance[scope] : orphan ? guidance.MISSING : {
    PASS: "标签成分与单一纤维申报一致，仅通过本项核验。",
    REJECT: "标签成分与单一纤维申报冲突，请核对原文。",
    UNCERTAIN: "缺少可核验的完整比例，或文字置信度不足，请人工复核。"
  }[verdict];
  const reference: RuleResultCandidate = {
    rule_id: "B001", rule_version: "v2.0", severity: "BLOCKER", rule_title: "Single label consistency",
    verdict, evidence_anchors: verdict === "UNCERTAIN" ? [] : anchors, reasoning: reason,
  };
  const candidate = proposed ?? verdict;
  const gate = runStopGateHook([{ ...reference, verdict: candidate }], {}, {
    deterministicResults: [reference],
    anchorClarity: anchor => lines[anchors.indexOf(anchor)]?.clarity_score,
  });
  return { verdict: gate.approved ? candidate : "UNCERTAIN" as Verdict,
    reason: gate.approved ? reason : "模型与证据核验不一致，转人工复核。",
    rule_verdict: verdict, gate, anchors,
    context: scan.blocks.filter(b=>!b.quote.includes("%")), scope: scope ?? null, source: scan.source, width: scan.width, height: scan.height };
}
