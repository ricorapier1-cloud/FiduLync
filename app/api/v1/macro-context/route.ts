import 'server-only';

import { createHash } from 'node:crypto';
import { authenticateMacroApiClient } from '@/lib/macroApiAuth';
import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { generatePairDossier, G8_PAIRS } from '@/lib/macro/dossierEngine';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { buildGoldMacroContext } from '@/lib/macro/goldAndRegimeEngine';
import { MACRO_CONTEXT_V1_SCHEMA_VERSION, type MacroContextPayload, type MacroSymbolBias } from '@/types/desk';
import { evaluateSovereignShield } from '@/lib/quant/sovereignShield';
import { getLatestMT5Heartbeat } from '@/lib/quant/mt5Heartbeat';
import { getStrategyValidationGate } from '@/lib/quant/strategyValidationGate';
import { RESEARCH_OBJECTIVES } from '@/lib/quant/researchObjectives';
import { getPointInTimeIntegrity } from '@/lib/quant/pointInTimeIntegrity';
import { getActiveMarketSession } from '@/lib/marketSessions';
import { evaluatePairEventRisk } from '@/lib/macro/calendarGovernance';
import { calculateMacroConviction } from '@/lib/macro/macroConviction';
import { isFreshByCadence } from '@/lib/macro/freshnessCadence';
import { getFreshCotPosition } from '@/lib/macro/cotStatistics';
import { getGlobalKillSwitchState } from '@/lib/quant/globalKillSwitch';
import { MACROLYNC_MAX_RISK_PER_TRADE_PCT } from '@/lib/quant/riskPolicy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function authenticate(request: Request): { clientId: string; rateLimitKey: string; accountKey: string | null } | null {
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const candidate = (request.headers.get('x-macro-key')?.trim() || bearer).trim();
  if (!candidate) return null;

  return authenticateMacroApiClient(
    candidate,
    process.env.MACRO_API_CLIENT_KEYS,
    process.env.MACRO_API_TOKEN,
  );
}

async function consumePersistentRateLimit(key: string, limit: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const keyHash = createHash('sha256').update(key).digest('hex');
  const { data, error } = await getSupabaseAdmin().rpc('consume_api_rate_limit', {
    p_key_hash: keyHash,
    p_limit: limit,
    p_window_seconds: 60,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object') throw new Error('Rate-limit service returned an invalid response.');
  const result = data as Record<string, unknown>;
  return {
    allowed: result.allowed === true,
    retryAfterSeconds: Number.isInteger(result.retry_after_seconds)
      ? Math.max(1, Number(result.retry_after_seconds))
      : 60,
  };
}


type ScoreHistoryRow = { bias_score: number | null; snapshot_at_utc: string; evidence_status: string };

async function getScoreVelocity(symbol: string, currentScore: number | null): Promise<MacroContextPayload['score_velocity']> {
  try {
    const { data, error } = await getSupabaseAdmin().from('macrolinc_daily_score_ledger')
      .select('bias_score,snapshot_at_utc,evidence_status')
      .eq('symbol', symbol).eq('snapshot_kind', 'DAILY')
      .eq('record_type', 'REAL').eq('model_version', 'MACROLYNC_DAILY_SCORE_V1')
      .order('snapshot_at_utc', { ascending: false }).limit(21);
    if (error) throw error;
    const history = (data ?? []) as ScoreHistoryRow[];
    const previous = (days: number) => history.find((row) => {
      const age = Date.now() - Date.parse(row.snapshot_at_utc);
      return row.bias_score !== null && age >= days * 86_400_000 && age <= (days + 2) * 86_400_000;
    });
    const delta = (days: number) => {
      const row = previous(days);
      return currentScore === null || row?.bias_score === null || row?.bias_score === undefined
        ? null : Number((currentScore - row.bias_score).toFixed(2));
    };
    const d1 = delta(1), d5 = delta(5), d20 = delta(20);
    const classification = d1 === null ? 'UNAVAILABLE' : Math.abs(d1) < 3 ? 'STABLE'
      : d5 !== null && Math.sign(d1) !== Math.sign(d5) ? 'FADING'
        : d5 !== null && Math.sign(d1) === Math.sign(d5) && Math.abs(d1) > Math.abs(d5) / 5
          ? 'ACCELERATING' : 'BUILDING';
    return { change_1d: d1, change_5d: d5, change_20d: d20, classification,
      sample_count: history.length, history_status: history.length ? 'RECORDED' : 'NO_HISTORY' };
  } catch {
    return { change_1d: null, change_5d: null, change_20d: null, classification: 'UNAVAILABLE', sample_count: 0, history_status: 'STORAGE_UNAVAILABLE' };
  }
}

function activeMarketSession(date = new Date()): 'LONDON' | 'NY' | 'CLOSED' {
  const session = getActiveMarketSession(date);
  return session === 'NEW_YORK' ? 'NY' : session;
}

const MACRO_CONTEXT_RESPONSE_TTL_MS = 60_000;

const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

export async function GET(request: Request) {
  let identity: { clientId: string; rateLimitKey: string; accountKey: string | null } | null;
  try {
    identity = await authenticate(request);
  } catch (error) {
    console.error('Macro Context authentication store unavailable:', error);
    return NextResponse.json({ error: 'Authentication service is temporarily unavailable.' }, { status: 503, headers });
  }

  if (!identity) {
    const secret = process.env.MACRO_API_TOKEN?.trim();
    const status = !secret || secret.length < 32 ? 503 : 401;
    return NextResponse.json(
      { error: status === 503 ? 'Macro context API is not configured for authenticated access.' : 'Unauthorized.' },
      { status, headers }
    );
  }

  const ip = request.headers.get('x-real-ip')?.trim()
    || request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
    || 'unknown';
  try {
    const [ipLimit, identityLimit] = await Promise.all([
      consumePersistentRateLimit(`ip:${ip}`, 60),
      consumePersistentRateLimit(identity.rateLimitKey, 30),
    ]);
    if (!ipLimit.allowed || !identityLimit.allowed) {
      const retryAfter = Math.max(ipLimit.allowed ? 0 : ipLimit.retryAfterSeconds, identityLimit.allowed ? 0 : identityLimit.retryAfterSeconds);
      return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: { ...headers, 'Retry-After': String(retryAfter) } });
    }
  } catch (error) {
    console.error('Macro Context rate-limit store unavailable:', error);
    return NextResponse.json({ error: 'Request protection service is temporarily unavailable.' }, { status: 503, headers });
  }

  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get('symbol') ?? searchParams.get('pair') ?? 'EURUSD').trim().toUpperCase();
  if (!G8_PAIRS.includes(symbol as typeof G8_PAIRS[number])) {
    return NextResponse.json({ error: 'Invalid symbol. Use a six-character FX pair or XAUUSD.' }, { status: 400, headers });
  }

  try {
    const contextNow = Date.now();
    const [snapshot, latestHeartbeat, validationGate, pointInTimeIntegrity, globalKillSwitch] = await Promise.all([
      getMacroSnapshot(),
      getLatestMT5Heartbeat(identity.accountKey ?? undefined),
      getStrategyValidationGate(),
      getPointInTimeIntegrity(),
      getGlobalKillSwitchState(),
    ]);
    const goldContext = symbol === 'XAUUSD' ? await buildGoldMacroContext(snapshot) : null;
    const dossier = generatePairDossier(snapshot, symbol);
    const goldBias = goldContext?.goldBiasScore ?? null;
    const goldVerdict = goldContext?.directionalVerdict ?? 'INSUFFICIENT_EVIDENCE';
    const goldAvailable = Boolean(goldContext?.overallState === 'AVAILABLE' && goldBias !== null);
    const activeSession = activeMarketSession();
    const pairEventRisk = evaluatePairEventRisk(snapshot, symbol, contextNow);
    const calendarVerified = pairEventRisk.calendarVerified;
    const newsLockoutActive = pairEventRisk.lockoutActive || dossier.eventRiskLockout;
    const highImpactEvents = pairEventRisk.relevantEvents
      .map((event) => ({ event, minutes: (Date.parse(event.scheduledAt) - Date.now()) / 60_000 }))
      .filter((item) => Number.isFinite(item.minutes));
    const macroConviction = calculateMacroConviction(snapshot, symbol, new Date(contextNow));
    const goldRealYield = goldContext?.drivers.DFII10.state === 'HEALTHY'
      ? goldContext.drivers.DFII10.value : null;
    const goldVix = snapshot.vix && isFreshByCadence(snapshot.vix.observationDate, 'DAILY')
      ? snapshot.vix.value : null;
    const goldHedgeAligned = symbol === 'XAUUSD'
      && goldAvailable
      && goldVerdict === 'BULLISH'
      && goldBias !== null
      && goldBias >= 65
      && goldRealYield !== null && goldRealYield <= 2.25
      && goldVix !== null && goldVix >= 20 && goldVix < 28;
    const effectiveMacroConvictionScore = symbol === 'XAUUSD'
      ? goldAvailable && goldBias !== null ? Math.max(0, goldBias) : null
      : macroConviction.macroConvictionScore;
    const effectiveRegimeAlignment = symbol === 'XAUUSD'
      ? goldHedgeAligned ? 'ALIGNED' as const : goldAvailable ? 'DIVERGENT' as const : 'UNAVAILABLE' as const
      : macroConviction.regimeAlignment;
    const volatilityRegime = macroConviction.vixRiskMultiplier === 1 ? 'NORMAL' as const
      : macroConviction.vixRiskMultiplier === 0.5 ? 'ELEVATED' as const
        : macroConviction.vixRiskMultiplier === 0 ? 'CRISIS' as const : 'UNAVAILABLE' as const;
    const nearestHighImpact = [...highImpactEvents].sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes))[0];
    const nearestRateDecision = highImpactEvents
      .filter((item) => /rate decision|interest rate|monetary policy decision|policy rate/i.test(item.event.title))
      .sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes))[0];
    const isRateDecision = Boolean(nearestRateDecision && Math.abs(nearestRateDecision.minutes) <= 60);
    const shieldEventMinutesAway = isRateDecision ? nearestRateDecision!.minutes : nearestHighImpact?.minutes ?? null;
    const crowdedPositions = snapshot.cot.flatMap((position) => {
      const freshPosition = getFreshCotPosition(snapshot, position.market);
      return freshPosition ? [{ symbol: freshPosition.market, percentile: freshPosition.percentile! }] : [];
    });
    const hasFreshBrokerHeartbeat = Boolean(latestHeartbeat && latestHeartbeat.fresh);
    const governance = hasFreshBrokerHeartbeat && latestHeartbeat ? {
      tradesToday: latestHeartbeat.dailyClosedTrades,
      lossesToday: latestHeartbeat.dailyLosses,
      rollingSevenDayDrawdownPct: latestHeartbeat.rollingSevenDayDrawdownPct,
      ledgerVerified: latestHeartbeat.governanceVerified,
    } : {
      tradesToday: null,
      lossesToday: null,
      rollingSevenDayDrawdownPct: null,
      ledgerVerified: false,
    };

    const freshVix = snapshot.vix && isFreshByCadence(snapshot.vix.observationDate, 'DAILY') ? snapshot.vix.value : null;
    const sovereignShield = evaluateSovereignShield({
      vix: freshVix,
      eventMinutesAway: shieldEventMinutesAway,
      isCentralBankRateDecision: isRateDecision,
      cotPercentiles: crowdedPositions,
      governance,
    });
    const symbolBiases: Record<string, MacroSymbolBias> = Object.fromEntries(G8_PAIRS.map((candidate) => {
      if (candidate === 'XAUUSD') {
        const score = goldContext?.goldBiasScore ?? null;
        const available = score !== null && goldVerdict !== 'INSUFFICIENT_EVIDENCE';
        return [candidate, {
          biasScore: available ? score : null,
          directionalVerdict: available ? goldVerdict : 'INSUFFICIENT_EVIDENCE',
          macroRiskRegime: goldContext?.liquidityRegime ?? 'INSUFFICIENT_EVIDENCE',
          confidence: available && goldContext
            ? goldContext.evidenceCoveragePct >= 100 ? 'MODERATE' : 'LOW'
            : 'INSUFFICIENT_EVIDENCE',
        }];
      }
      const item = generatePairDossier(snapshot, candidate);
      const available = item.confidence !== 'INSUFFICIENT_EVIDENCE';
      return [candidate, {
        biasScore: available ? item.biasScore : null,
        directionalVerdict: !available ? 'INSUFFICIENT_EVIDENCE'
          : item.fundamentalBias.includes('BULLISH') ? 'BULLISH'
            : item.fundamentalBias.includes('BEARISH') ? 'BEARISH' : 'NEUTRAL',
        macroRiskRegime: item.macroRegime,
        confidence: item.confidence,
      }];
    }));
    const hasFreshBaseCot = getFreshCotPosition(snapshot, dossier.base === 'XAU' ? 'GOLD' : dossier.base) !== undefined;
    const hasFreshQuoteCot = getFreshCotPosition(snapshot, dossier.quote) !== undefined;
    const selectedBias = symbolBiases[symbol];
    const macroGatePass = symbol === 'XAUUSD'
      ? goldHedgeAligned
      : macroConviction.macroConvictionScore !== null
        && macroConviction.macroConvictionScore >= 65
        && macroConviction.regimeAlignment === 'ALIGNED'
        && macroConviction.liquidityWindowActive;
    const macroAllowedDirection: MacroContextPayload['allowedDirection'] = symbol === 'XAUUSD'
      ? goldHedgeAligned ? 'BUY' : 'NONE'
      : macroConviction.direction === 'LONG_BASE' ? 'BUY'
        : macroConviction.direction === 'SHORT_BASE' ? 'SELL' : 'NONE';
    const macroBiasDirectionMatches = macroAllowedDirection === 'BUY'
      ? selectedBias?.directionalVerdict === 'BULLISH'
      : macroAllowedDirection === 'SELL'
        ? selectedBias?.directionalVerdict === 'BEARISH' : false;
    const allowedToTrade = Boolean(validationGate.verified && pointInTimeIntegrity.status === 'VERIFIED' && sovereignShield.allowedToTrade
      && selectedBias?.biasScore !== null
      && macroBiasDirectionMatches
      && Math.abs(selectedBias?.biasScore ?? 0) >= 20
      && effectiveMacroConvictionScore !== null && effectiveMacroConvictionScore >= 65
      && macroGatePass && macroAllowedDirection !== 'NONE' && !newsLockoutActive
      && !globalKillSwitch.active);
    const effectiveAllowed = allowedToTrade;
    const macroBiasScore = macroConviction.macroBiasScore;
    const directionalRegime: MacroContextPayload['directional_regime'] = macroBiasScore === null
      ? 'INSUFFICIENT_EVIDENCE'
      : macroBiasScore > 0 ? 'BULLISH' : macroBiasScore < 0 ? 'BEARISH' : 'NEUTRAL';
    const eventCatalyst = pairEventRisk.activeEvent ?? pairEventRisk.nextCatalyst;
    const minutesToRelease = pairEventRisk.activeEventMinutesAway
      ?? (pairEventRisk.nextCatalyst
        ? (Date.parse(pairEventRisk.nextCatalyst.scheduledAt) - contextNow) / 60_000
        : null);
    // DEPRECATED COMPATIBILITY FIELD: advisory macro context only; the connected EA owns enforcement.
    const riskMultiplier: MacroContextPayload['risk_multiplier'] = globalKillSwitch.active
      || newsLockoutActive
      || directionalRegime === 'INSUFFICIENT_EVIDENCE'
      || macroConviction.vixRiskMultiplier === null
      || macroConviction.vixRiskMultiplier === 0
      ? 0
      : macroConviction.vixRiskMultiplier === 0.5 || macroConviction.factors.cotCrowdingGuard === 'APPLIED'
        ? 0.5 : 1;
    // DEPRECATED COMPATIBILITY STATUS: advisory/monitoring only, never a MacroLync execution permission.
    const deskStatus: MacroContextPayload['deskStatus'] = !effectiveAllowed ? 'LOCKOUT'
      : sovereignShield.maxAllowedRiskPct <= 0.5 ? 'HALF_RISK' : 'CLEARED';
    const deskLockoutReason = effectiveAllowed ? null
      : globalKillSwitch.active ? globalKillSwitch.reason ?? 'MANUAL_GLOBAL_KILL_SWITCH'
        : pointInTimeIntegrity.status !== 'VERIFIED' ? pointInTimeIntegrity.blockers[0] ?? 'POINT_IN_TIME_PROVENANCE_NOT_VERIFIED'
        : !validationGate.verified ? validationGate.blockers[0] ?? 'STRATEGY_VALIDATION_NOT_APPROVED'
          : !sovereignShield.governanceVerified ? 'MT5 account governance ledger is not connected and verified'
          : symbol === 'XAUUSD' && !goldHedgeAligned
            ? 'XAUUSD requires a verified bullish gold signal, supportive 10Y TIPS real yield, and VIX stress below crisis lockout'
            : !macroGatePass ? (macroConviction.blockers[0] ?? 'MACRO_CONVICTION_INPUTS_INCOMPLETE')
              : !macroConviction.liquidityWindowActive ? 'Outside the approved UTC London/New York liquidity windows'
                : newsLockoutActive ? 'Verified high-impact pair-currency event is inside its blackout window'
                  : macroAllowedDirection === 'NONE' ? 'Macro direction is unavailable or neutral'
                    : !macroBiasDirectionMatches ? 'Pair-dossier bias conflicts with the macro-governance direction'
                    : !sovereignShield.allowedToTrade ? sovereignShield.blockReasons[0] ?? 'Sovereign Shield lockout'
                      : 'Macro governance requirements are not satisfied';
    const activeSessionWat: MacroContextPayload['activeSessionWat'] = activeSession === 'NY' ? 'NEW_YORK'
      : activeSession === 'LONDON' ? 'LONDON' : 'OFF_SESSION';

    const scoreVelocity = await getScoreVelocity(symbol, selectedBias?.biasScore ?? null);

    const generatedAtUtc = new Date().toISOString();
    const expiresAtUtc = new Date(Date.parse(generatedAtUtc) + MACRO_CONTEXT_RESPONSE_TTL_MS).toISOString();
    const payload: MacroContextPayload = {
      schema_version: MACRO_CONTEXT_V1_SCHEMA_VERSION,
      generated_at_utc: generatedAtUtc,
      expires_at: expiresAtUtc,
      lockout_until: pairEventRisk.lockoutUntilUtc,
      timezone: 'Africa/Lagos',
      macro_bias_score: macroBiasScore,
      score_velocity: scoreVelocity,
      directional_regime: directionalRegime,
      event_lockout: newsLockoutActive,
      lockout_reason: pairEventRisk.reason ?? (newsLockoutActive ? 'VERIFIED_PAIR_EVENT_LOCKOUT' : null),
      next_catalyst_utc: eventCatalyst?.scheduledAt ?? null,
      minutes_to_release: Number.isFinite(minutesToRelease) ? minutesToRelease : null,
      global_kill_switch: {
        active: globalKillSwitch.active,
        reason: globalKillSwitch.reason,
        updated_at_utc: globalKillSwitch.updatedAtUtc,
      },
      risk_multiplier: riskMultiplier,
      allowedToTrade: effectiveAllowed,
      deskStatus,
      killSwitchActive: globalKillSwitch.active,
      killSwitchReason: globalKillSwitch.active ? globalKillSwitch.reason : null,
      maxRiskPct: effectiveAllowed && !globalKillSwitch.active
        ? Math.min(sovereignShield.maxAllowedRiskPct, MACROLYNC_MAX_RISK_PER_TRADE_PCT) : 0,
      activeSessionWat,
      deskLockoutReason,
      allowedDirection: effectiveAllowed ? macroAllowedDirection : 'NONE',
      biasScore: selectedBias?.biasScore ?? null,
      directionalVerdict: selectedBias?.directionalVerdict ?? 'INSUFFICIENT_EVIDENCE',
      newsLockoutActive,
      macroConvictionScore: effectiveMacroConvictionScore,
      volatilityRegime,
      regimeAlignment: effectiveRegimeAlignment,
      vixRiskMultiplier: macroConviction.vixRiskMultiplier,
      liquidityWindow: macroConviction.liquidityWindow,
      liquidityWindowActive: macroConviction.liquidityWindowActive,
      macroConvictionBlockers: symbol === 'XAUUSD' && !goldHedgeAligned
        ? ['XAUUSD_HEDGE_REQUIRES_SUPPORTIVE_10Y_TIPS_AND_VIX_STRESS_ALIGNMENT', ...macroConviction.blockers]
        : macroConviction.blockers,
      currencyStrength: macroConviction.currencyStrength,
      activeSession,
      macroRiskRegime: selectedBias?.macroRiskRegime ?? 'INSUFFICIENT_EVIDENCE',
      symbols: symbolBiases,
      decisionScope: 'MACRO_GATE_ONLY',
      sovereignShield: {
        status: sovereignShield.status,
        maxAllowedRiskPct: Math.min(sovereignShield.maxAllowedRiskPct, MACROLYNC_MAX_RISK_PER_TRADE_PCT),
        blockReasons: sovereignShield.blockReasons,
        crowdedUnwindRisk: sovereignShield.crowdedUnwindRisk,
        governanceVerified: sovereignShield.governanceVerified,
      },
      symbol: dossier.symbol,
      base: dossier.base,
      quote: dossier.quote,
      macro_regime: symbol === 'XAUUSD' ? (goldContext?.liquidityRegime ?? 'INSUFFICIENT_EVIDENCE') : dossier.macroRegime,
      fundamental_bias: symbol === 'XAUUSD' ? (goldVerdict === 'BULLISH' ? 'BULLISH' : goldVerdict === 'BEARISH' ? 'BEARISH' : 'NEUTRAL') : dossier.fundamentalBias,
      decision_status: symbol === 'XAUUSD' ? (goldAvailable ? 'RESEARCH_CONTEXT_AVAILABLE' : 'INSUFFICIENT_EVIDENCE') : dossier.confidence === 'INSUFFICIENT_EVIDENCE' ? 'INSUFFICIENT_EVIDENCE' : 'RESEARCH_CONTEXT_AVAILABLE',
      bias_score: symbol === 'XAUUSD' ? (goldAvailable ? goldBias : null) : dossier.confidence === 'INSUFFICIENT_EVIDENCE' ? null : dossier.biasScore,
      confidence: symbol === 'XAUUSD' ? (goldAvailable ? 'LOW' : 'INSUFFICIENT_EVIDENCE') : dossier.confidence,
      confidence_basis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY',
      research_objectives: RESEARCH_OBJECTIVES,
      strategy_validation: {
        status: validationGate.status,
        verified: validationGate.verified,
        approved_report_id: validationGate.approvedReportId,
        blockers: validationGate.blockers,
      },
      point_in_time_integrity: pointInTimeIntegrity,
      policy_diff_bps: symbol === 'XAUUSD' ? null : dossier.confidence === 'INSUFFICIENT_EVIDENCE' ? null : dossier.policyDiffBps,
      real_policy_rate_diff_bps: symbol === 'XAUUSD' ? null : dossier.confidence === 'INSUFFICIENT_EVIDENCE' ? null : dossier.realPolicyRateDiffBps,
      real_yield_diff_bps: null,
      two_year_yield_diff_bps: symbol === 'XAUUSD' ? null : dossier.twoYearYieldDiffBps,
      cot_percentile_diff: symbol === 'XAUUSD' || !hasFreshBaseCot || !hasFreshQuoteCot
        ? null : dossier.cotPercentileDiff,
      cross_asset_confirmation: symbol === 'XAUUSD' ? (goldContext?.liquidityRegime ?? 'INSUFFICIENT_EVIDENCE') : dossier.crossAssetConfirmation,
      daily_governance: {
        state: !hasFreshBrokerHeartbeat ? 'NOT_CONNECTED_TO_SERVER'
          : latestHeartbeat?.governanceVerified ? 'VERIFIED_FROM_MT5_HEARTBEAT'
            : 'CONNECTED_GOVERNANCE_UNVERIFIED',
        trades_taken: hasFreshBrokerHeartbeat ? latestHeartbeat!.dailyClosedTrades : null,
        losses: hasFreshBrokerHeartbeat ? latestHeartbeat!.dailyLosses : null,
        rolling_7d_drawdown_pct: hasFreshBrokerHeartbeat ? latestHeartbeat!.rollingSevenDayDrawdownPct : null,
        drawdown_sample_count: hasFreshBrokerHeartbeat ? latestHeartbeat!.drawdownSampleCount : 0,
        daily_stats_time_basis: hasFreshBrokerHeartbeat ? latestHeartbeat!.dailyStatsTimeBasis : null,
        heartbeat_received_at_utc: hasFreshBrokerHeartbeat ? latestHeartbeat!.receivedAtUtc : null,
        governance_verified: Boolean(hasFreshBrokerHeartbeat && latestHeartbeat?.governanceVerified),
        locked: !hasFreshBrokerHeartbeat || !latestHeartbeat?.governanceVerified
          || (latestHeartbeat?.dailyLosses ?? 0) >= 2,
        authority: 'MT5_ACCOUNT_SIDE_ENFORCEMENT_REQUIRED',
      },
      calendar_verified: calendarVerified,
      event_risk_status: !calendarVerified ? 'UNVERIFIED_CALENDAR' : newsLockoutActive ? 'PAIR_EVENT_LOCKOUT' : 'PROVIDER_CALENDAR',
      news_lockout: newsLockoutActive,
      next_catalyst: calendarVerified && dossier.nextCatalyst ? {
        title: dossier.nextCatalyst.title,
        scheduled_at_utc: dossier.nextCatalyst.scheduledAt,
        region: dossier.nextCatalyst.region,
        impact: dossier.nextCatalyst.impact,
        lockout_active: dossier.nextCatalyst.lockoutActive,
      } : null,
      invalidation_triggers: symbol === 'XAUUSD' ? (goldContext?.invalidationTriggers ?? []) : dossier.invalidationTriggers,
      provenance: {
        as_of_utc: snapshot.asOf,
        source_mode: snapshot.source,
        calendar_source: calendarVerified ? snapshot.calendarSource : 'unavailable',
        calendar_provider: calendarVerified ? snapshot.calendarProvider ?? null : null,
        calendar_retrieved_at_utc: calendarVerified ? snapshot.calendarRetrievedAtUtc ?? null : null,
        calendar_coverage_end_utc: calendarVerified ? snapshot.calendarCoverageEndUtc ?? null : null,
        calendar_coverage_currencies: calendarVerified ? snapshot.calendarCoverageCurrencies ?? [] : [],
        calendar_source_latency_ms: calendarVerified ? snapshot.calendarLatencyMs ?? null : null,
        cot_source: snapshot.cotSource ?? 'unavailable',
      },
      disclaimer: 'Read-only macro research. Macro conviction is a deterministic factor-strength score, not a win probability. Confidence denotes evidence completeness, not a win probability. No 60–65% win rate or 1:2 realised reward-to-risk result is claimed. Trade permission remains locked until owner-approved out-of-sample validation, complete point-in-time provenance, verified MT5 account governance and broker-executable market data are present.',
    };
    return NextResponse.json(payload, { status: 200, headers });
  } catch (error) {
    console.error('Macro context query failed:', error);
    return NextResponse.json({ error: 'Macro context service is temporarily unavailable.' }, { status: 503, headers });
  }
}
