import { NextResponse } from 'next/server';
import { authenticateMacroApiClient } from '@/lib/macroApiAuth';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';
import { parseEAMarketTelemetry } from '@/lib/quant/eaMarketTelemetry';
import { getLatestEAMarketTelemetry } from '@/lib/quant/eaMarketTelemetryStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function authenticate(request: Request) {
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

async function authorize(request: Request) {
  const identity = authenticate(request);
  if (!identity) {
    return { response: NextResponse.json({ error: 'Unauthorized telemetry client.' }, { status: 401, headers }) };
  }
  if (!identity.accountKey) {
    return { response: NextResponse.json({ error: 'This EA client must be explicitly bound to a linked MT5 account before telemetry can be accepted.' }, { status: 403, headers }) };
  }
  try {
    const rate = await consumeRequestRateLimit(request, `ea-market-telemetry:${identity.rateLimitKey}`, 30);
    if (!rate.allowed) {
      return { response: NextResponse.json({ error: 'EA telemetry rate limit exceeded.' }, {
        status: 429,
        headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
      }) };
    }
  } catch (error) {
    console.error('EA telemetry rate limiter unavailable:', error);
    return { response: NextResponse.json({ error: 'Telemetry protection service unavailable.' }, { status: 503, headers }) };
  }
  return { identity };
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if ('response' in auth) return auth.response;

  const parsedBody = await readBoundedJson(request, 16_384);
  if (parsedBody.ok === false) return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status, headers });
  const parsed = parseEAMarketTelemetry(parsedBody.value);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: 422, headers });

  const { symbol, timestampUtc, metrics } = parsed.value;
  const { error } = await getSupabaseAdmin()
    .from('macrolinc_ea_market_telemetry')
    .insert({
      client_id: auth.identity.clientId,
      account_key: auth.identity.accountKey,
      symbol,
      timestamp_utc: timestampUtc,
      ...{
        atr_ratio: metrics.atrRatio,
        realized_range_ratio: metrics.realizedRangeRatio,
        volatility_z: metrics.volatilityZ,
        spread_ratio: metrics.spreadRatio,
        spread_robust_z: metrics.spreadRobustZ,
        tick_gap_seconds: metrics.tickGapSeconds,
        expected_tick_gap_seconds: metrics.expectedTickGapSeconds,
        usd_impulse_z: metrics.usdImpulseZ,
        cross_pair_dislocation_bps: metrics.crossPairDislocationBps,
        cross_pair_dislocation_z: metrics.crossPairDislocationZ,
        trend_slope_inflection: metrics.trendSlopeInflection,
        daily_loss_pct: metrics.dailyLossPct,
        hwm_drawdown_pct: metrics.hwmDrawdownPct,
        margin_usage_pct: metrics.marginUsagePct,
        five_minute_drawdown_velocity_pct: metrics.fiveMinuteDrawdownVelocityPct,
      },
    });
  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Duplicate telemetry timestamp rejected.' }, { status: 409, headers });
    }
    console.error('EA market telemetry persistence failed:', error);
    return NextResponse.json({ error: 'Telemetry could not be durably persisted.' }, { status: 503, headers });
  }

  return NextResponse.json({
    status: 'TELEMETRY_ACCEPTED',
    client_id: auth.identity.clientId,
    symbol,
    timestamp_utc: timestampUtc,
    source_quality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
    note: 'Authenticated client telemetry is persisted for monitoring. It is not independently broker-verified and cannot by itself authorize execution.',
  }, { status: 202, headers });
}

export async function GET(request: Request) {
  const auth = await authorize(request);
  if ('response' in auth) return auth.response;

  const symbol = (new URL(request.url).searchParams.get('symbol') ?? '').trim().toUpperCase();
  const parsed = parseEAMarketTelemetry({
    symbol,
    timestampUtc: new Date().toISOString(),
    metrics: {
      atrRatio: 0, realizedRangeRatio: 0, volatilityZ: 0, spreadRatio: 0,
      spreadRobustZ: 0, tickGapSeconds: 0, expectedTickGapSeconds: 1,
      usdImpulseZ: 0, crossPairDislocationBps: 0, crossPairDislocationZ: 0,
      trendSlopeInflection: false, dailyLossPct: 0, hwmDrawdownPct: 0,
      marginUsagePct: 0, fiveMinuteDrawdownVelocityPct: 0,
    },
  });
  if (!parsed.ok) return NextResponse.json({ error: 'Unsupported symbol.' }, { status: 400, headers });

  try {
    const latest = await getLatestEAMarketTelemetry(auth.identity.clientId, auth.identity.accountKey, symbol);
    if (!latest) return NextResponse.json({ status: 'UNAVAILABLE', symbol, source_quality: null }, { status: 200, headers });
    const ageMs = Date.now() - Date.parse(latest.timestampUtc);
    const freshness = ageMs >= -10_000 && ageMs <= 30_000 ? 'FRESH' : 'STALE';
    return NextResponse.json({
      status: freshness,
      ...latest,
      age_seconds: Math.max(0, Math.round(ageMs / 1000)),
    }, { status: 200, headers });
  } catch (error) {
    console.error('EA market telemetry read failed:', error);
    return NextResponse.json({ error: 'Telemetry store unavailable.' }, { status: 503, headers });
  }
}
