import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { deriveMT5AccountKey, recordMT5Heartbeat, isFreshMT5Timestamp } from '@/lib/quant/mt5Heartbeat';
import { getMt5AccountMarketIdentity } from '@/lib/mt5AccountAccess';
import { evaluateSovereignShield } from '@/lib/quant/sovereignShield';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { buildGoldMacroContext } from '@/lib/macro/goldAndRegimeEngine';
import { getStrategyValidationGate } from '@/lib/quant/strategyValidationGate';
import { getPointInTimeIntegrity } from '@/lib/quant/pointInTimeIntegrity';
import { isForwardCalendarVerified, evaluatePairEventRisk } from '@/lib/macro/calendarGovernance';
import { getGlobalKillSwitchState } from '@/lib/quant/globalKillSwitch';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function authenticate(request: Request): boolean {
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const candidate = (request.headers.get('x-macro-key')?.trim() || bearer).trim();
  if (!candidate) return false;

  const dedicatedIngestToken = process.env.MT5_ACCOUNT_INGEST_TOKEN?.trim();
  const validTokens = dedicatedIngestToken
    ? [dedicatedIngestToken]
    : [
      process.env.MACRO_API_TOKEN?.trim(),
      process.env.MACROLYNC_API_SECRET?.trim(),
      process.env.ALGO_PRIVATE_API_KEY?.trim(),
    ].filter((token): token is string => Boolean(token && token.length >= 32));

  // A configured ingest token takes exclusive precedence over legacy shared credentials.
  return validTokens.reduce((matched, valid) => safeEqual(candidate, valid) || matched, false);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  if (!authenticate(request)) {
    return NextResponse.json({ error: 'Unauthorized MT5 heartbeat request.' }, { status: 401 });
  }

  try {
    const rateLimit = await consumeRequestRateLimit(request, 'mt5-heartbeat', 30);
    if (!rateLimit.allowed) {
      return NextResponse.json({ error: 'MT5 heartbeat rate limit exceeded.' }, {
        status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds), 'Cache-Control': 'no-store' },
      });
    }
  } catch (error) {
    console.error('MT5 heartbeat rate-limit service unavailable:', error);
    return NextResponse.json({ error: 'Heartbeat security controls are unavailable. Governance remains locked.' }, { status: 503 });
  }

  const parsed = await readBoundedJson(request, 32_768);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const body = parsed.value;
  if (!isRecord(body)) {
    return NextResponse.json({ error: 'Missing heartbeat payload.' }, { status: 400 });
  }

  const login = typeof body.login === 'string' ? body.login.trim() : '';
  const server = typeof body.server === 'string' ? body.server.trim() : '';
  const broker = typeof body.broker === 'string' ? body.broker.trim() : null;
  const timestampUtc = typeof body.timestampUtc === 'string' ? body.timestampUtc.trim() : '';
  const accountEquity = typeof body.accountEquity === 'number' && Number.isFinite(body.accountEquity)
    ? body.accountEquity : null;
  const accountBalance = typeof body.accountBalance === 'number' && Number.isFinite(body.accountBalance)
    ? body.accountBalance : null;
  const dailyClosedTrades = typeof body.dailyClosedTrades === 'number'
    && Number.isSafeInteger(body.dailyClosedTrades) ? body.dailyClosedTrades : null;
  const dailyLosses = typeof body.dailyLosses === 'number'
    && Number.isSafeInteger(body.dailyLosses) ? body.dailyLosses : null;
  const dailyStatsTimeBasis = body.dailyStatsTimeBasis;

  let openCurrencyLegs: string[] | null = null;
  if (body.openCurrencyLegs !== undefined && body.openCurrencyLegs !== null) {
    if (!Array.isArray(body.openCurrencyLegs)
      || body.openCurrencyLegs.length > 32
      || !body.openCurrencyLegs.every((item) => typeof item === 'string' && /^[A-Z0-9._-]{3,16}$/.test(item))) {
      return NextResponse.json({ error: 'openCurrencyLegs must be an array of valid broker symbols.' }, { status: 422 });
    }
    openCurrencyLegs = body.openCurrencyLegs as string[];
  }

  const hasExtendedTelemetry = ['floatingPnl', 'activeSpreadPoints', 'activeSpreadSymbol', 'exposureByCurrency']
    .some((key) => Object.hasOwn(body, key));
  let floatingPnl: number | null = null;
  let activeSpreadPoints: number | null = null;
  let activeSpreadSymbol: string | null = null;
  let exposureByCurrency: Record<string, number> | null = null;
  if (hasExtendedTelemetry) {
    const rawExposure = body.exposureByCurrency;
    if (typeof body.floatingPnl !== 'number' || !Number.isFinite(body.floatingPnl)
      || typeof body.activeSpreadPoints !== 'number' || !Number.isFinite(body.activeSpreadPoints)
      || body.activeSpreadPoints < 0
      || typeof body.activeSpreadSymbol !== 'string'
      || !/^[A-Za-z0-9._-]{3,32}$/.test(body.activeSpreadSymbol)
      || typeof rawExposure !== 'object' || rawExposure === null || Array.isArray(rawExposure)) {
      return NextResponse.json({ error: 'Extended heartbeat telemetry must include finite PnL, spread, symbol and currency exposure.' }, { status: 422 });
    }
    const entries = Object.entries(rawExposure);
    if (entries.length > 24 || entries.some(([currency, value]) =>
      !/^[A-Z]{3}$/.test(currency) || typeof value !== 'number' || !Number.isFinite(value))) {
      return NextResponse.json({ error: 'exposureByCurrency must contain at most 24 finite three-letter currency values.' }, { status: 422 });
    }
    floatingPnl = body.floatingPnl;
    activeSpreadPoints = body.activeSpreadPoints;
    activeSpreadSymbol = body.activeSpreadSymbol;
    exposureByCurrency = Object.fromEntries(entries) as Record<string, number>;
  }

  if (!login || login.length > 32 || !server || server.length > 128
    || accountEquity === null || accountEquity <= 0
    || accountBalance === null || accountBalance <= 0
    || dailyClosedTrades === null || dailyClosedTrades < 0
    || dailyLosses === null || dailyLosses < 0 || dailyLosses > dailyClosedTrades
    || dailyStatsTimeBasis !== 'BROKER_SERVER_DAY'
    || !timestampUtc || !isFreshMT5Timestamp(timestampUtc)) {
    return NextResponse.json({
      error: 'Incomplete or invalid MT5 heartbeat. Require broker identity, positive equity/balance, explicit daily counts, broker-day basis and a fresh timezone-aware UTC timestamp.',
    }, { status: 422 });
  }

  const accountKey = deriveMT5AccountKey(login, server);
  try {
    const linkedAccount = await getMt5AccountMarketIdentity(accountKey);
    if (!linkedAccount || linkedAccount.account_mode !== 'REAL') {
      return NextResponse.json({ error: 'A linked real MT5 account is required for governance heartbeats. Demo and contest accounts cannot clear the execution gate.' }, { status: 403 });
    }
  } catch (error) {
    console.error('MT5 account mode verification failed:', error);
    return NextResponse.json({ error: 'Linked MT5 account mode could not be verified. Governance remains locked.' }, { status: 503 });
  }

  let stored;
  try {
    stored = await recordMT5Heartbeat({
      login,
      server,
      broker,
      accountEquity,
      accountBalance,
      dailyClosedTrades,
      dailyLosses,
      dailyStatsTimeBasis: 'BROKER_SERVER_DAY',
      openCurrencyLegs,
      ...(hasExtendedTelemetry ? {
        floatingPnl,
        activeSpreadPoints,
        activeSpreadSymbol,
        exposureByCurrency,
      } : {}),
      timestampUtc,
      accountKey: typeof body.accountKey === 'string' ? body.accountKey : undefined,
    });
  } catch (error) {
    console.error('MT5 heartbeat persistence rejected:', error);
    return NextResponse.json({
      error: 'MT5 heartbeat could not be durably verified. Governance remains locked.',
    }, { status: 503 });
  }

  let globalKillSwitch: Awaited<ReturnType<typeof getGlobalKillSwitchState>>;
  try {
    globalKillSwitch = await getGlobalKillSwitchState();
  } catch (error) {
    console.error('Global kill-switch state unavailable during MT5 heartbeat:', error);
    return NextResponse.json({
      error: 'Global governance control is unavailable. Governance remains locked.',
    }, { status: 503 });
  }

  const [snapshot, validationGate, pointInTimeIntegrity] = await Promise.all([
    getMacroSnapshot(), getStrategyValidationGate(), getPointInTimeIntegrity(),
  ]);
  const goldContext = await buildGoldMacroContext(snapshot);
  const vix = goldContext.drivers.VIXCLS.state === 'HEALTHY' ? goldContext.drivers.VIXCLS.value : null;
  const calendarVerified = isForwardCalendarVerified(snapshot);
  const eurUsdEventRisk = evaluatePairEventRisk(snapshot, 'EURUSD', Date.now());
  const usdJpyEventRisk = evaluatePairEventRisk(snapshot, 'USDJPY', Date.now());
  const newsLockoutActive = !calendarVerified || eurUsdEventRisk.lockoutActive || usdJpyEventRisk.lockoutActive;
  const sovereignShield = evaluateSovereignShield({
    vix,
    governance: {
      tradesToday: stored.dailyClosedTrades,
      lossesToday: stored.dailyLosses,
      rollingSevenDayDrawdownPct: stored.rollingSevenDayDrawdownPct,
      ledgerVerified: stored.governanceVerified,
    },
  });

  const dailyLossLimitReached = stored.dailyLosses >= 2;
  const drawdownLimitReached = stored.rollingSevenDayDrawdownPct !== null
    && stored.rollingSevenDayDrawdownPct <= -4.0;
  // DEPRECATED COMPATIBILITY TELEMETRY: advisory only; each EA enforces its own local policy.
  const killSwitchActive = globalKillSwitch.active
    || !stored.governanceVerified
    || !validationGate.verified
    || pointInTimeIntegrity.status !== 'VERIFIED'
    || dailyLossLimitReached
    || drawdownLimitReached
    || (vix !== null && vix >= 28.0)
    || newsLockoutActive
    || sovereignShield.status === 'BLACK_SWAN_LOCKOUT';

  const killSwitchReason = globalKillSwitch.active ? globalKillSwitch.reason ?? 'MANUAL_GLOBAL_KILL_SWITCH'
    : !stored.governanceVerified
    ? 'Seven-day MT5 equity history is not yet complete and verified'
    : !validationGate.verified ? (validationGate.blockers[0] ?? 'Strategy has no owner-approved out-of-sample validation')
      : pointInTimeIntegrity.status !== 'VERIFIED' ? (pointInTimeIntegrity.blockers[0] ?? 'Point-in-time provenance is not verified')
        : stored.dailyLosses >= 2 ? 'Daily loss limit reached (broker server day)'
      : drawdownLimitReached ? 'Verified seven-day peak-to-trough equity drawdown limit breached'
        : newsLockoutActive ? 'Economic calendar is unavailable or a high-impact event is inside the lockout window'
          : vix !== null && vix >= 28.0 ? 'VIX crisis lockout (VIX >= 28.0)'
            : sovereignShield.blockReasons[0] ?? null;

  const deskStatus = killSwitchActive || !sovereignShield.allowedToTrade ? 'LOCKOUT'
    : sovereignShield.maxAllowedRiskPct <= 0.5 ? 'HALF_RISK' : 'CLEARED';

  return NextResponse.json({
    status: 'HEARTBEAT_PERSISTED',
    accountKey: stored.accountKey,
    receivedAtUtc: stored.receivedAtUtc,
    deskStatus,
    allowedDirection: 'NONE',
    maxRiskPct: killSwitchActive ? 0 : sovereignShield.maxAllowedRiskPct,
    stopLossDistance: null,
    newsLockoutActive,
    killSwitchActive,
    killSwitchReason,
    openLegsCount: stored.openCurrencyLegs?.length ?? null,
    floatingPnl: stored.floatingPnl,
    exposureByCurrency: stored.exposureByCurrency,
    activeSpreadPoints: stored.activeSpreadPoints,
    activeSpreadSymbol: stored.activeSpreadSymbol,
    accountGovernance: {
      dailyClosedTrades: stored.dailyClosedTrades,
      dailyLosses: stored.dailyLosses,
      dailyStatsTimeBasis: stored.dailyStatsTimeBasis,
      rollingSevenDayDrawdownPct: stored.rollingSevenDayDrawdownPct,
      drawdownSampleCount: stored.drawdownSampleCount,
      drawdownCoverageComplete: stored.drawdownCoverageComplete,
      governanceVerified: stored.governanceVerified,
      strategyValidationStatus: validationGate.status,
      strategyValidationBlockers: validationGate.blockers,
      pointInTimeIntegrityStatus: pointInTimeIntegrity.status,
      pointInTimeIntegrityBlockers: pointInTimeIntegrity.blockers,
      allowedToTrade: !killSwitchActive && sovereignShield.allowedToTrade && validationGate.verified,
    },
  });
}
