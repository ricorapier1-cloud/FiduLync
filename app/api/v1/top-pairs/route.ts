import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { G8_PAIRS, generatePairDossier } from '@/lib/macro/dossierEngine';
import { buildGoldMacroContext } from '@/lib/macro/goldAndRegimeEngine';
import { getStrategyValidationGate } from '@/lib/quant/strategyValidationGate';
import { getPointInTimeIntegrity } from '@/lib/quant/pointInTimeIntegrity';
import { getPairCalendarRisk } from '@/lib/macro/calendarRisk';

export const dynamic = 'force-dynamic';

// The personal desk ranks only the explicitly configured primary FX watchlist.
// XAU/USD is evaluated separately by its dedicated gold model below.
const PRIMARY_FX_WATCHLIST = ['EURUSD', 'GBPUSD', 'USDJPY'] as const;

type Candidate = {
  rank: number;
  symbol: string;
  direction: 'BUY' | 'SELL';
  macroScore: number;
  confidence: 'HIGH' | 'MODERATE' | 'LOW';
  confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY';
  evidenceCoveragePct: number;
  regime: string;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  nextCatalyst: { title: string; scheduledAt: string; impact: 'High' | 'Medium' } | null;
  eventRiskLockout: boolean;
  eventRiskVerified: boolean;
  eventRiskStatus: 'PROVIDER_CALENDAR' | 'UNVERIFIED_CALENDAR';
  tradeReadiness: 'RESEARCH_ONLY_NOT_VALIDATED' | 'BLOCKED_CALENDAR_UNAVAILABLE' | 'BLOCKED_EVENT_LOCKOUT' | 'AWAIT_TECHNICAL_CONFIRMATION';
  uncrowded: boolean;
  baseCrowdingPercentile: number | null;
  quoteCrowdingPercentile: number | null;
};

function isFresh(date: string | undefined, maxAgeDays: number): boolean {
  if (!date) return false;
  const timestamp = Date.parse(date);
  const age = Date.now() - timestamp;
  return Number.isFinite(timestamp) && age >= -5 * 60_000 && age <= maxAgeDays * 86_400_000;
}

function readiness(strategyValidated: boolean, pointInTimeVerified: boolean, calendarVerified: boolean, eventLockout: boolean): Candidate['tradeReadiness'] {
  if (!strategyValidated || !pointInTimeVerified) return 'RESEARCH_ONLY_NOT_VALIDATED';
  if (!calendarVerified) return 'BLOCKED_CALENDAR_UNAVAILABLE';
  if (eventLockout) return 'BLOCKED_EVENT_LOCKOUT';
  return 'AWAIT_TECHNICAL_CONFIRMATION';
}

export async function GET() {
  try {
    const [snapshot, validationGate, pointInTimeIntegrity] = await Promise.all([
      getMacroSnapshot(),
      getStrategyValidationGate(),
      getPointInTimeIntegrity(),
    ]);
    // MacroLync verifies the forward calendar; the EA independently enforces terminal-native event protection.
    const gold = await buildGoldMacroContext(snapshot).catch((error) => {
      console.warn('Gold opportunity input unavailable; continuing with FX candidates:', error);
      return null;
    });
    const fx = PRIMARY_FX_WATCHLIST.filter((symbol) => G8_PAIRS.includes(symbol as typeof G8_PAIRS[number]))
      .map((symbol) => generatePairDossier(snapshot, symbol))
      .filter((dossier) => (dossier.confidence === 'HIGH' || dossier.confidence === 'MODERATE')
        && Math.abs(dossier.biasScore) >= 20
        && dossier.macroRegime !== 'INSUFFICIENT_EVIDENCE')
      .sort((left, right) => {
        const rank = (value: string) => value === 'HIGH' ? 2 : value === 'MODERATE' ? 1 : 0;
        return rank(right.confidence) - rank(left.confidence) || Math.abs(right.biasScore) - Math.abs(left.biasScore);
      })
      .slice(0, 5)
      .map((dossier): Omit<Candidate, 'rank'> => {
        const base = snapshot.currencies.find((item) => item.code === dossier.base);
        const quote = snapshot.currencies.find((item) => item.code === dossier.quote);
        const essential = [
          base?.policyRateSource === 'provider' && isFresh(base.policyRateObservationDate, 180),
          base?.inflationSource === 'provider' && isFresh(base.inflationObservationDate, 45),
          quote?.policyRateSource === 'provider' && isFresh(quote.policyRateObservationDate, 180),
          quote?.inflationSource === 'provider' && isFresh(quote.inflationObservationDate, 45),
        ];
        const baseCotPosition = snapshot.cot.find((item) => item.market === dossier.base && item.sampleSize !== undefined
          && item.sampleSize >= 52 && item.percentile !== null && isFresh(item.reportDate, 10));
        const quoteCotPosition = snapshot.cot.find((item) => item.market === dossier.quote && item.sampleSize !== undefined
          && item.sampleSize >= 52 && item.percentile !== null && isFresh(item.reportDate, 14));
        const hasFreshBaseCot = Boolean(baseCotPosition);
        const hasFreshQuoteCot = Boolean(quoteCotPosition);
        const baseCrowdingPercentile = baseCotPosition?.percentile ?? null;
        const quoteCrowdingPercentile = quoteCotPosition?.percentile ?? null;
        const uncrowded = baseCrowdingPercentile !== null && quoteCrowdingPercentile !== null
          && baseCrowdingPercentile > 10 && baseCrowdingPercentile < 90
          && quoteCrowdingPercentile > 10 && quoteCrowdingPercentile < 90;
        const optional = [dossier.twoYearYieldDiffBps !== null, hasFreshBaseCot && hasFreshQuoteCot];
        const calendarRisk = getPairCalendarRisk(snapshot, dossier.symbol);
        return {
          symbol: dossier.symbol,
          uncrowded,
          baseCrowdingPercentile,
          quoteCrowdingPercentile,
          direction: dossier.fundamentalBias.includes('BULLISH') ? 'BUY' : 'SELL',
          macroScore: dossier.biasScore,
          confidence: dossier.confidence === 'HIGH' ? 'HIGH' : 'MODERATE',
          confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY',
          evidenceCoveragePct: Math.round((essential.filter(Boolean).length + optional.filter(Boolean).length) / 6 * 100),
          regime: dossier.macroRegime,
          supportingEvidence: dossier.supportingEvidence.filter((item) => !item.startsWith('No verified')).slice(0, 3),
          contradictingEvidence: dossier.contradictingEvidence.filter((item) => !item.startsWith('No verified')).slice(0, 2),
          nextCatalyst: calendarRisk.nextCatalyst ? { title: calendarRisk.nextCatalyst.title, scheduledAt: calendarRisk.nextCatalyst.scheduledAt, impact: calendarRisk.nextCatalyst.impact } : null,
          eventRiskLockout: calendarRisk.lockoutActive,
          eventRiskVerified: calendarRisk.verified,
          eventRiskStatus: calendarRisk.verified ? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR',
          tradeReadiness: readiness(validationGate.verified, pointInTimeIntegrity.status === 'VERIFIED', calendarRisk.verified, calendarRisk.lockoutActive),
        };
      });

    const goldCandidate: Omit<Candidate, 'rank'> | null = gold && gold.overallState === 'AVAILABLE'
      && gold.goldBiasScore !== null && Math.abs(gold.goldBiasScore) >= 20
      && (gold.directionalVerdict === 'BULLISH' || gold.directionalVerdict === 'BEARISH')
      ? {
        symbol: 'XAUUSD',
        uncrowded: false,
        baseCrowdingPercentile: null,
        quoteCrowdingPercentile: null,
        direction: gold.directionalVerdict === 'BULLISH' ? 'BUY' : 'SELL',
        macroScore: gold.goldBiasScore,
        confidence: gold.evidenceCoveragePct >= 80 ? 'MODERATE' : 'LOW',
        confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY',
        evidenceCoveragePct: gold.evidenceCoveragePct,
        regime: gold.liquidityRegime,
        supportingEvidence: gold.supportingEvidence.slice(0, 3),
        contradictingEvidence: gold.contradictingEvidence.slice(0, 2),
        nextCatalyst: getPairCalendarRisk(snapshot, 'XAUUSD').nextCatalyst ? { title: getPairCalendarRisk(snapshot, 'XAUUSD').nextCatalyst!.title, scheduledAt: getPairCalendarRisk(snapshot, 'XAUUSD').nextCatalyst!.scheduledAt, impact: getPairCalendarRisk(snapshot, 'XAUUSD').nextCatalyst!.impact } : null,
        eventRiskLockout: getPairCalendarRisk(snapshot, 'XAUUSD').lockoutActive,
        eventRiskVerified: getPairCalendarRisk(snapshot, 'XAUUSD').verified,
        eventRiskStatus: getPairCalendarRisk(snapshot, 'XAUUSD').verified ? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR',
        tradeReadiness: readiness(validationGate.verified, pointInTimeIntegrity.status === 'VERIFIED', getPairCalendarRisk(snapshot, 'XAUUSD').verified, getPairCalendarRisk(snapshot, 'XAUUSD').lockoutActive),
      } : null;

    // Reserve one slot for independently evidenced XAU/USD whenever its
    // dedicated gold engine has sufficient coverage; rank all shown candidates
    // by evidence confidence and directional magnitude.
    const shortlist = [...fx.slice(0, goldCandidate ? 4 : 5), ...(goldCandidate ? [goldCandidate] : [])]
      .sort((left, right) => {
        const rank = (value: Candidate['confidence']) => value === 'HIGH' ? 3 : value === 'MODERATE' ? 2 : 1;
        return rank(right.confidence) - rank(left.confidence)
          || Math.abs(right.macroScore) - Math.abs(left.macroScore)
          || right.evidenceCoveragePct - left.evidenceCoveragePct;
      })
      .slice(0, 5);
    const candidates = shortlist.map((candidate, index) => ({ ...candidate, rank: index + 1 }));
    return NextResponse.json({
      schemaVersion: '1.1.0',
      generatedAtUtc: new Date().toISOString(),
      snapshotAsOfUtc: snapshot.asOf,
      dataSourceState: snapshot.source,
      confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY',
      strategyValidationStatus: validationGate.status,
      strategyValidationBlockers: validationGate.blockers,
      pointInTimeIntegrityStatus: pointInTimeIntegrity.status,
      pointInTimeIntegrityBlockers: pointInTimeIntegrity.blockers,
      status: candidates.length ? 'CANDIDATES_AVAILABLE' : 'NO_QUALIFIED_CANDIDATES',
      candidates,
      methodology: 'Screens the configured primary FX watchlist (EUR/USD, GBP/USD and USD/JPY) and the independent XAU/USD macro engine. Satellite FX crosses are excluded from the primary desk shortlist. FX candidates require fresh provider policy and inflation evidence; COT and yield inputs increase evidence coverage. Gold uses official Treasury history, CBOE VIX, CFTC positioning and optional approved FRED credit-spread evidence. Scores rank relative macro evidence; they are not a calibrated win probability.',
      eventRiskAuthority: 'MACROLYNC_FORWARD_CALENDAR_PLUS_MT5_NATIVE',
      disclaimer: 'Research shortlist only. MacroLync requires a verified 72-hour forward calendar and applies pair-specific high-impact blackout windows. The connected MT5 EA must independently verify its terminal-native calendar before entries. Broker quotes, technical structure, spread, session and account risk remain EA responsibilities.',
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    console.error('Macro opportunity ranking failed:', error);
    return NextResponse.json({ status: 'UNAVAILABLE', candidates: [], error: 'Macro opportunity ranking is temporarily unavailable.' }, {
      status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }
}
