export type ScoreComponentFreshness = 'FRESH_OFFICIAL' | 'RETRIEVED_ONLY' | 'STALE' | 'UNKNOWN';
export type ScoreConfidence = 'HIGH' | 'LOW' | 'VERY_LOW' | 'STALE' | 'NEUTRAL';
export function classifyScoreComponentFreshness(item: Record<string, unknown>, now = new Date()): ScoreComponentFreshness {
  if (item.provenanceStatus === 'RETRIEVED_ONLY' || item.officialReleaseTimestamp == null || item.vintageTimestamp == null) return 'RETRIEVED_ONLY';
  const status = item.freshness ?? item.freshnessStatus;
  if (status === 'STALE' || status === 'stale') return 'STALE';
  if (status === 'FRESH' || status === 'LATEST PUBLISHED' || status === 'fresh') return 'FRESH_OFFICIAL';
  const date = typeof item.observationDate === 'string' ? Date.parse(item.observationDate) : NaN;
  if (!Number.isFinite(date) || date > now.getTime()) return 'UNKNOWN';
  return now.getTime() - date <= 3 * 86400000 ? 'FRESH_OFFICIAL' : 'STALE';
}
export function evaluateScoreConfidencePolicy(input: { score: number | null; baseStrong: boolean; providerDown: boolean; scoreExpired: boolean; componentFreshness: ScoreComponentFreshness[] }): { confidence: ScoreConfidence; riskMultiplier: number; penalties: string[] } {
  if (input.providerDown || input.scoreExpired || input.score === null || !Number.isFinite(input.score)) return { confidence: 'STALE', riskMultiplier: 0, penalties: ['PROVIDER_DOWN_OR_SCORE_EXPIRED'] };
  if (Math.abs(input.score) < 25) return { confidence: 'NEUTRAL', riskMultiplier: 0.25, penalties: ['ABSOLUTE_SCORE_BELOW_25'] };
  if (input.componentFreshness.length === 0 || input.componentFreshness.includes('UNKNOWN')) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['FRESHNESS_CLASSIFICATION_UNKNOWN'] };
  const retrieved = input.componentFreshness.includes('RETRIEVED_ONLY'), stale = input.componentFreshness.includes('STALE');
  if (retrieved && stale) return { confidence: 'VERY_LOW', riskMultiplier: 0.25, penalties: ['STALE_AND_RETRIEVED_ONLY'] };
  if (retrieved) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['RETRIEVED_ONLY'] };
  if (stale) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['STALE_DAILY_SOURCE'] };
  if (!input.baseStrong || input.componentFreshness.some(x => x !== 'FRESH_OFFICIAL')) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['EVIDENCE_NOT_STRONG_OR_OFFICIAL'] };
  return { confidence: 'HIGH', riskMultiplier: 1, penalties: [] };
}
