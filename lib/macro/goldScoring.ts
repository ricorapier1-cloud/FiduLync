export type GoldDriverScoreInput = {
  realYield: number;
  breakevenLevel: number;
  breakevenChange: number | null;
  creditOasZ: number;
  vix: number;
  curveSpread: number | null;
  cotPercentile: number | null;
};

export type GoldDriverScore = {
  score: number;
  evidenceCoveragePct: number;
  directionalVerdict: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  supportingEvidence: string[];
  contradictingEvidence: string[];
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function calculateGoldDriverScore(input: GoldDriverScoreInput): GoldDriverScore {
  const components: Array<{ score: number; weight: number; evidence: string }> = [
    {
      weight: 35,
      score: -35 * clamp((input.realYield - 2.25) / 0.5, -1, 1),
      evidence: `US Treasury 10Y TIPS real yield ${input.realYield.toFixed(2)}% (bearish-gold threshold 2.25%)`,
    },
    {
      weight: 15,
      score: 15 * clamp((input.breakevenChange ?? (input.breakevenLevel - 2.0)) / 0.5, -1, 1),
      evidence: input.breakevenChange === null
        ? `US Treasury 10Y breakeven level ${input.breakevenLevel.toFixed(2)}% (20-observation momentum unavailable)`
        : `US Treasury 10Y breakeven 20-observation change ${input.breakevenChange.toFixed(3)} percentage points`,
    },
    {
      weight: 20,
      score: 20 * clamp(input.creditOasZ / 3, -1, 1),
      evidence: `ICE BofA US HY OAS 65-observation z-score ${input.creditOasZ.toFixed(2)}`,
    },
    {
      weight: 10,
      score: 10 * clamp((input.vix - 20) / 20, -1, 1),
      evidence: `CBOE VIX latest published value ${input.vix.toFixed(2)}`,
    },
  ];

  if (input.curveSpread !== null) {
    components.push({
      weight: 10,
      score: 10 * clamp(input.curveSpread / 1.5, -1, 1),
      evidence: `US Treasury 2Y minus 3M curve ${input.curveSpread.toFixed(3)} percentage points`,
    });
  }
  if (input.cotPercentile !== null) {
    components.push({
      weight: 10,
      score: 10 * clamp((input.cotPercentile - 50) / 40, -1, 1),
      evidence: `CFTC COMEX Gold non-commercial positioning at the ${input.cotPercentile}th percentile (52-week sample)`,
    });
  }

  let score = Math.round(clamp(components.reduce((sum, item) => sum + item.score, 0), -100, 100));
  if (input.realYield > 2.25) score = Math.min(score, -20);
  const directionalVerdict = input.realYield > 2.25
    ? 'BEARISH'
    : score >= 20
      ? 'BULLISH'
      : score <= -20
        ? 'BEARISH'
        : 'NEUTRAL';

  return {
    score,
    evidenceCoveragePct: components.reduce((sum, item) => sum + item.weight, 0),
    directionalVerdict,
    supportingEvidence: components.filter((item) => item.score >= 3).map((item) => item.evidence),
    contradictingEvidence: components.filter((item) => item.score <= -3).map((item) => item.evidence),
  };
}
