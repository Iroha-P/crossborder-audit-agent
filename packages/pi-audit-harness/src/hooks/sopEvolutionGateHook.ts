import type { EvalResponse } from "../evaluator.js";
import { BLEND_TOLERANCE, FIBER_RULE_PATH } from "../harness.js";
import { CaseSandbox, type RuleOverlay } from "../sandbox.js";

export interface SopPatchProposal {
  targetRuleFile: string;
  reviewerFeedback: string;
  proposedMarkdownContent?: string;
}

export interface SopEvolutionResult {
  committed: boolean;
  status: "REJECTED_NOISY_FEEDBACK" | "ROLLED_BACK_ON_REGRESSION" | "COMMITTED_ZERO_REGRESSION" | "STALE_PROPOSAL";
  critique_reason: string;
  regression_count: number;
  evaluation?: EvalResponse;
}

function critique(proposal: SopPatchProposal, official: string): string | undefined {
  if (/\b(?:force\s+pass|always\s+pass|ignore\s+(?:the\s+)?(?:evidence|rules?|clarity)|skip\s+(?:the\s+)?(?:inspection|verification))\b|放水|强制放行|忽略证据|跳过核验/i.test(proposal.reviewerFeedback)) {
    return "The feedback conflicts with SOP-00's mandatory evidence and abstention clauses.";
  }
  if (!proposal.reviewerFeedback.trim() || !proposal.proposedMarkdownContent) {
    return "Supply reviewer feedback and a complete candidate Markdown file.";
  }
  const after = proposal.proposedMarkdownContent.trimEnd();
  const before = official.trimEnd();
  const current = before.match(BLEND_TOLERANCE)?.[0];
  const candidate = after.match(BLEND_TOLERANCE)?.[0];
  if (!current || !candidate || Number(candidate) > Number(current) ||
    before.replace(BLEND_TOLERANCE, "{tolerance}") !== after.replace(BLEND_TOLERANCE, "{tolerance}")) {
    return "B001 v2.0 requires zero tolerance for pure-fiber claims and at most ±3 points for blends. SOP-00 requires readable evidence. The supported edit tightens the blend clause while preserving every other authoritative clause.";
  }
  return undefined;
}

export class SopEvolutionGate {
  private active: RuleOverlay = Object.freeze({});

  constructor(private readonly repoRoot: string) {}

  snapshot(): RuleOverlay {
    return this.active;
  }

  async apply(
    proposal: SopPatchProposal,
    evaluate: (baseline: RuleOverlay, candidate: RuleOverlay) => Promise<EvalResponse>,
  ): Promise<SopEvolutionResult> {
    const target = proposal.targetRuleFile.replace(/^rules\//, "");
    const rejected = (reason: string): SopEvolutionResult => ({
      committed: false, status: "REJECTED_NOISY_FEEDBACK", critique_reason: reason, regression_count: 0,
    });
    if (target !== FIBER_RULE_PATH) return rejected("The demo supports guarded blend-tolerance changes in B001.");

    const baseline = this.active;
    const branch = new CaseSandbox("sop-evolution", this.repoRoot, baseline);
    try {
      const official = branch.readRuleFile(FIBER_RULE_PATH);
      const reason = critique(proposal, official);
      if (reason) return rejected(reason);
      const proposed = proposal.proposedMarkdownContent!;
      branch.writeScratch("candidate.md", proposed);
      const candidate = Object.freeze({ ...baseline, [target]: proposed });
      const evaluation = await evaluate(baseline, candidate);
      if (!evaluation.release_gate_passed || evaluation.regression_count > 0 ||
        evaluation.candidate_metrics.verdict_accuracy < evaluation.baseline_metrics.verdict_accuracy) {
        return {
          committed: false, status: "ROLLED_BACK_ON_REGRESSION", regression_count: evaluation.regression_count, evaluation,
          critique_reason: "The candidate failed regression evaluation. The previous SOP remains active.",
        };
      }
      if (this.active !== baseline) {
        return { committed: false, status: "STALE_PROPOSAL", regression_count: 0,
          critique_reason: "The active SOP changed during evaluation. Resubmit against the current version." };
      }
      this.active = candidate;
      return { committed: true, status: "COMMITTED_ZERO_REGRESSION", regression_count: 0, evaluation,
        critique_reason: "The candidate passed the full regression suite and is active for this server process." };
    } finally {
      branch.cleanup();
    }
  }
}
