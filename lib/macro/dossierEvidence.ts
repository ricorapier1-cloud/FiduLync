import type { MacroRegime } from '@/types/macro';

export type SignedDirectionalEvidence = {
  difference: number;
  positiveText: string;
  negativeText: string;
};

export function classifyDirectionalEvidence(
  biasScore: number,
  evidence: SignedDirectionalEvidence[],
): { supporting: string[]; contradicting: string[] } {
  const supporting: string[] = [];
  const contradicting: string[] = [];
  for (const item of evidence) {
    if (item.difference === 0) continue;
    const text = item.difference > 0 ? item.positiveText : item.negativeText;
    if (biasScore !== 0 && Math.sign(item.difference) === Math.sign(biasScore)) supporting.push(text);
    else contradicting.push(text);
  }
  return { supporting, contradicting };
}

export function resolveDossierRegime(
  globalRegime: MacroRegime,
  essentialEvidenceVerified: boolean,
  policyDiffBps: number | null,
  realPolicyRateDiffBps: number | null,
  twoYearYieldDiffBps: number | null,
): MacroRegime {
  const alignedPairEvidence = essentialEvidenceVerified
    && policyDiffBps !== null && policyDiffBps !== 0
    && realPolicyRateDiffBps !== null && Math.sign(realPolicyRateDiffBps) === Math.sign(policyDiffBps)
    && twoYearYieldDiffBps !== null && twoYearYieldDiffBps !== 0
    && Math.sign(twoYearYieldDiffBps) === Math.sign(policyDiffBps);
  return globalRegime === 'INSUFFICIENT_EVIDENCE' && alignedPairEvidence
    ? 'POLICY_DIVERGENCE_CARRY'
    : globalRegime;
}
