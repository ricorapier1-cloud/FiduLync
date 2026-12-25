/** Canonical internal freshness states; source labels are normalized at ingestion. */
export type ScoreComponentFreshness = 'FRESH_OFFICIAL' | 'RETRIEVED_ONLY' | 'STALE' | 'UNKNOWN';
/** Confidence assigned by the score ledger policy; no legacy MODERATE state. */
export type ScoreConfidence = 'HIGH' | 'LOW' | 'VERY_LOW' | 'STALE' | 'NEUTRAL';
/** Evidence admissibility persisted with a score publication. */
export type ScoreEvidenceStatus = 'VERIFIED' | 'PARTIAL' | 'INSUFFICIENT_EVIDENCE';
export function classifyScoreComponentFreshness(item: Record<string, unknown>, now = new Date()): ScoreComponentFreshness {
  if (item.provenanceStatus === 'RETRIEVED_ONLY' || item.officialReleaseTimestamp == null || item.vintageTimestamp == null) return 'RETRIEVED_ONLY';
  const status = item.freshness ?? item.freshnessStatus;
  if (status === 'STALE' || status === 'stale') return 'STALE';
  if (status === 'FRESH' || status === 'LATEST PUBLISHED' || status === 'fresh') return 'FRESH_OFFICIAL';
  const date = typeof item.observationDate === 'string' ? Date.parse(item.observationDate) : NaN;
  if (!Number.isFinite(date) || date > now.getTime()) return 'UNKNOWN';
  const series = typeof item.seriesId === 'string' ? item.seriesId : '';
  const frequency = series.startsWith('COT_') ? 'WEEKLY' : /INFLATION|GDP|UNEMPLOYMENT|WAGE|CPI|PCE/.test(series) ? 'MONTHLY' : 'DAILY';
  const maxAge = frequency === 'WEEKLY' ? 12 : frequency === 'MONTHLY' ? 45 : 3;
  return now.getTime() - date <= maxAge * 86400000 ? 'FRESH_OFFICIAL' : 'STALE';
}
export function evaluateScoreConfidencePolicy(input: { score: number | null; providerDown: boolean; scoreExpired: boolean; componentFreshness: ScoreComponentFreshness[] }): { confidence: ScoreConfidence; riskMultiplier: number; penalties: string[] } {
  if (input.providerDown || input.scoreExpired || input.score === null || !Number.isFinite(input.score)) return { confidence: 'STALE', riskMultiplier: 0, penalties: ['PROVIDER_DOWN_OR_SCORE_EXPIRED'] };
  if (Math.abs(input.score) < 25) return { confidence: 'NEUTRAL', riskMultiplier: 0.25, penalties: ['ABSOLUTE_SCORE_BELOW_25'] };
  if (input.componentFreshness.length === 0 || input.componentFreshness.includes('UNKNOWN')) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['FRESHNESS_CLASSIFICATION_UNKNOWN'] };
  const retrieved = input.componentFreshness.includes('RETRIEVED_ONLY'), stale = input.componentFreshness.includes('STALE');
  if (retrieved && stale) return { confidence: 'VERY_LOW', riskMultiplier: 0.25, penalties: ['STALE_AND_RETRIEVED_ONLY'] };
  if (retrieved) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['RETRIEVED_ONLY'] };
  if (stale) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['STALE_DAILY_SOURCE'] };
  if (input.componentFreshness.some(x => x !== 'FRESH_OFFICIAL')) return { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['EVIDENCE_NOT_STRONG_OR_OFFICIAL'] };
  return { confidence: 'HIGH', riskMultiplier: 1, penalties: [] };
}
