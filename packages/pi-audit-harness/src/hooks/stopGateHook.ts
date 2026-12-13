import { composition } from "../localChecks.js";

export interface EvidenceAnchor {
  file_id: string;
  material_type: "PACKAGE_IMG" | "ATTACHED_LABEL" | "CERTIFICATE";
  page: number;
  bbox: [number, number, number, number];
  quote: string;
  confidence: number;
}

export interface RuleResultCandidate {
  rule_id: string;
  rule_version: string;
  rule_title: string;
  severity: "BLOCKER" | "MAJOR" | "ADVISORY";
  verdict: "PASS" | "REJECT" | "UNCERTAIN";
  reasoning: string;
  remediation_suggestion?: string;
  evidence_anchors: EvidenceAnchor[];
}

export interface StopGateCheckResult {
  approved: boolean;
  vetoReasons: string[];
}

export interface StopGateOptions {
  anchorClarity?: (anchor: EvidenceAnchor) => number | undefined;
  anchorExists?: (anchor: EvidenceAnchor) => boolean;
  deterministicResults?: RuleResultCandidate[];
}

export function validBBox(value: unknown): value is EvidenceAnchor["bbox"] {
  return Array.isArray(value) && value.length === 4 &&
    value.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1) &&
    value[0] < value[2] && value[1] < value[3];
}

export function validAnchor(value: unknown): value is EvidenceAnchor {
  if (!value || typeof value !== "object") return false;
  const anchor = value as EvidenceAnchor;
  return typeof anchor.file_id === "string" && Boolean(anchor.file_id.trim()) &&
    ["PACKAGE_IMG", "ATTACHED_LABEL", "CERTIFICATE"].includes(anchor.material_type) &&
    Number.isInteger(anchor.page) && anchor.page >= 1 && validBBox(anchor.bbox) &&
    typeof anchor.quote === "string" && Number.isFinite(anchor.confidence) &&
    anchor.confidence >= 0 && anchor.confidence <= 1;
}

export function runStopGateHook(
  ruleResults: RuleResultCandidate[],
  materialClarityMap: Record<string, number>,
  options: StopGateOptions = {},
): StopGateCheckResult {
  const vetoReasons: string[] = [];
  const expected = options.deterministicResults;
  if (!Array.isArray(ruleResults) || (!ruleResults.length && expected?.length !== 0)) {
    return { approved: false, vetoReasons: ["Evaluate applicable rules before stopping."] };
  }

  const seen = new Set<string>();
  for (const rule of ruleResults) {
    if (!rule || typeof rule.rule_id !== "string" || typeof rule.rule_version !== "string" ||
      typeof rule.rule_title !== "string" || typeof rule.reasoning !== "string" ||
      !["PASS", "REJECT", "UNCERTAIN"].includes(rule.verdict) ||
      !["BLOCKER", "MAJOR", "ADVISORY"].includes(rule.severity) ||
      (rule.remediation_suggestion !== undefined && typeof rule.remediation_suggestion !== "string")) {
      vetoReasons.push("Malformed rule result. Include rule metadata, a valid verdict and reasoning.");
      continue;
    }
    const reference = expected?.find(item => item.rule_id === rule.rule_id);
    if (seen.has(rule.rule_id) || (expected && (!reference || reference.verdict !== rule.verdict ||
      reference.rule_version !== rule.rule_version || reference.severity !== rule.severity))) {
      vetoReasons.push(`Rule ${rule.rule_id} is duplicate, inapplicable or contradicts deterministic verification.`);
    }
    seen.add(rule.rule_id);
    if (!Array.isArray(rule.evidence_anchors) || (rule.verdict !== "UNCERTAIN" && !rule.evidence_anchors.length)) {
      vetoReasons.push(`Rule ${rule.rule_id} requires a valid evidence anchor for ${rule.verdict}.`);
      continue;
    }
    if (rule.verdict !== "UNCERTAIN") {
      if (!reference?.evidence_anchors.length) {
        vetoReasons.push("A decisive finding needs independent verification.");
      }
      if (rule.rule_id === "B001" && !rule.evidence_anchors.some(anchor =>
        validAnchor(anchor) && anchor.material_type === "ATTACHED_LABEL" && composition(anchor.quote).size > 0)) {
        vetoReasons.push("Missing fiber composition on the attached label.");
      }
    }
    if (reference && rule.verdict !== "UNCERTAIN" && reference.evidence_anchors.some(required =>
      !rule.evidence_anchors.some(anchor => validAnchor(anchor) && anchor.file_id === required.file_id &&
        anchor.material_type === required.material_type && anchor.page === required.page && anchor.quote.trim() === required.quote.trim() &&
        anchor.bbox.every((value, index) => Math.abs(value - required.bbox[index]) <= 1e-6)))) {
      vetoReasons.push(`Rule ${rule.rule_id} omits evidence required by deterministic verification.`);
    }
    for (const anchor of rule.evidence_anchors) {
      if (!validAnchor(anchor) || (options.anchorExists && !options.anchorExists(anchor))) {
        vetoReasons.push(`Rule ${rule.rule_id} has an invalid or unknown evidence anchor. Check file, page, bbox and verbatim quote.`);
        continue;
      }
      if (rule.verdict === "UNCERTAIN") continue;
      if (reference && !reference.evidence_anchors.some(a => a.file_id === anchor.file_id &&
          a.page === anchor.page && a.material_type === anchor.material_type && a.quote.trim() === anchor.quote.trim() &&
          a.bbox.every((x, index) => Math.abs(x - anchor.bbox[index]) <= 1e-6))) {
        vetoReasons.push("Citation does not support this rule.");
      }
      const clarity = options.anchorClarity?.(anchor) ??
        (Object.hasOwn(materialClarityMap, anchor.file_id) ? materialClarityMap[anchor.file_id] : undefined);
      if (!anchor.quote.trim() || anchor.confidence <= 0 || (clarity === undefined || !Number.isFinite(clarity) || clarity < 0.65 || clarity > 1)) {
        vetoReasons.push(`Rule ${rule.rule_id} cannot return ${rule.verdict} on unreadable evidence (${anchor.file_id}, clarity=${clarity ?? "unknown"}).`);
      }
    }
  }
  for (const reference of expected ?? []) {
    if (!seen.has(reference.rule_id)) vetoReasons.push(`Missing applicable rule ${reference.rule_id}.`);
  }
  return { approved: vetoReasons.length === 0, vetoReasons };
}
