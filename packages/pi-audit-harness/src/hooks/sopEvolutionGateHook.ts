import fs from "node:fs";

export interface SopPatchProposal {
  targetRuleFile: string;
  reviewerFeedback: string;
  feedbackAlignedWithLaw: boolean;
  critiqueReason: string;
  proposedMarkdownContent?: string;
}

export interface RegressionRunnerResult {
  regressionCount: number;
  candidateAccuracy: number;
  baselineAccuracy: number;
}

/**
 * Kernel Hook #3: `SopEvolutionGateHook` (Noise-Resistant Feedback Critique + Atomic Rollback).
 *
 * Directly addresses SHEIN O2's hardest requirement:
 * 1. Reject noisy/incorrect human feedback BEFORE touching rule SOP files;
 * 2. Snapshot original rule file, apply candidate SOP patch, and trigger regression evaluation;
 * 3. If `regressionCount > 0` (any previously passing case breaks), atomically restore snapshot!
 */
export async function applyGuardedSopPatch(
  proposal: SopPatchProposal,
  runRegressionSuite: () => Promise<RegressionRunnerResult>
): Promise<{ committed: boolean; status: string; regressionCount: number }> {
  if (!proposal.feedbackAlignedWithLaw || !proposal.proposedMarkdownContent) {
    return {
      committed: false,
      status: `REJECTED_NOISY_FEEDBACK: ${proposal.critiqueReason}`,
      regressionCount: 0,
    };
  }

  const originalContent = fs.readFileSync(proposal.targetRuleFile, "utf-8");
  try {
    fs.writeFileSync(proposal.targetRuleFile, proposal.proposedMarkdownContent, "utf-8");
    const evalRes = await runRegressionSuite();

    if (evalRes.regressionCount > 0 || evalRes.candidateAccuracy < evalRes.baselineAccuracy) {
      fs.writeFileSync(proposal.targetRuleFile, originalContent, "utf-8");
      return {
        committed: false,
        status: `ROLLED_BACK_ON_REGRESSION: ${evalRes.regressionCount} historical cases degraded.`,
        regressionCount: evalRes.regressionCount,
      };
    }

    return {
      committed: true,
      status: `COMMITTED_ZERO_REGRESSION: accuracy ${(evalRes.candidateAccuracy * 100).toFixed(1)}%`,
      regressionCount: 0,
    };
  } catch (err) {
    fs.writeFileSync(proposal.targetRuleFile, originalContent, "utf-8");
    throw err;
  }
}
