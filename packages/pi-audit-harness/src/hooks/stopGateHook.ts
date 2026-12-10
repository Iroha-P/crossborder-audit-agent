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

/**
 * Kernel Hook #1: `StopGateHook` (In-process `before_stop` deterministic guardrail).
 *
 * Why a Hook instead of Prompting:
 * Prompts are probabilistic; a Stop-Gate Hook deterministically vetoes completion and injects
 * corrective steering back into the `pi` Agent Loop whenever:
 * 1. A verdict is missing verifiable `[x1, y1, x2, y2]` bounding-box evidence;
 * 2. Bounding box coordinates fall outside normalized `[0, 1]` bounds;
 * 3. Underlying critical material has `clarity_score < 0.65`, yet the model hallucinates `PASS`.
 */
export function runStopGateHook(
  ruleResults: RuleResultCandidate[],
  materialClarityMap: Record<string, number>
): StopGateCheckResult {
  const vetoReasons: string[] = [];

  if (!ruleResults || ruleResults.length === 0) {
    return {
      approved: false,
      vetoReasons: ["No rule_results produced; must evaluate applicable rules before stopping."],
    };
  }

  for (const rr of ruleResults) {
    if (!rr.evidence_anchors || rr.evidence_anchors.length === 0) {
      vetoReasons.push(
        `Rule ${rr.rule_id} (${rr.verdict}) has 0 evidence_anchors. Attach exact file_id, page, bbox, and quote.`
      );
      continue;
    }

    for (const anc of rr.evidence_anchors) {
      const [x1, y1, x2, y2] = anc.bbox;
      const validCoords =
        [x1, y1, x2, y2].every((v) => typeof v === "number" && v >= 0 && v <= 1) &&
        x2 > x1 &&
        y2 > y1;
      if (!validCoords) {
        vetoReasons.push(
          `Rule ${rr.rule_id} anchor on ${anc.file_id} has invalid normalized bbox [${anc.bbox.join(", ")}].`
        );
      }

      const clarity = materialClarityMap[anc.file_id];
      if (clarity !== undefined && clarity < 0.65 && rr.verdict === "PASS") {
        vetoReasons.push(
          `Abstention violation on ${rr.rule_id}: material ${anc.file_id} has clarity_score=${clarity} (<0.65), cannot output PASS. Crop/de-glare or output UNCERTAIN.`
        );
      }
    }
  }

  return {
    approved: vetoReasons.length === 0,
    vetoReasons,
  };
}
