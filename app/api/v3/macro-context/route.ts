import { NextResponse } from 'next/server';
import { GET as getMacroContextV2 } from '@/app/api/v2/macro-context/route';
import { authenticateMacroApiClient } from '@/lib/macroApiAuth';
import { resolveMacroDecision } from '@/lib/macroDecision';
import { G8_PAIRS } from '@/lib/macro/dossierEngine';
import type { MacroContextV2Payload } from '@/types/desk';
import { getLatestEAMarketTelemetry } from '@/lib/quant/eaMarketTelemetryStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get('symbol') ?? searchParams.get('pair') ?? '').trim().toUpperCase();
  const direction = (searchParams.get('direction') ?? '').trim().toUpperCase();
  const requestedRiskPct = Number(searchParams.get('requested_risk_pct'));

  if (!G8_PAIRS.includes(symbol as typeof G8_PAIRS[number])) {
    return NextResponse.json({ error: 'Unsupported symbol.' }, { status: 400, headers });
  }
  if (direction !== 'BUY' && direction !== 'SELL') {
    return NextResponse.json({ error: 'direction must be BUY or SELL.' }, { status: 400, headers });
  }
  if (!Number.isFinite(requestedRiskPct) || requestedRiskPct <= 0 || requestedRiskPct > 100) {
    return NextResponse.json({ error: 'requested_risk_pct must be greater than 0 and no greater than 100.' }, { status: 400, headers });
  }

  // Reuse the existing protected v2 pipeline so v1/v2 governance and rate limits remain authoritative.
  const response = await getMacroContextV2(request);
  if (!response.ok) return response;
  const payload = await response.json() as MacroContextV2Payload;
  if (payload.schema_version !== '2.0.0') {
    return NextResponse.json({ error: 'Unsupported upstream macro context schema.' }, { status: 502, headers });
  }

  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const candidate = (request.headers.get('x-macro-key')?.trim() || bearer).trim();
  const identity = authenticateMacroApiClient(
    candidate,
    process.env.MACRO_API_CLIENT_KEYS,
    process.env.MACRO_API_TOKEN,
  );
  if (!identity) {
    return NextResponse.json({ error: 'Macro API client identity could not be verified.' }, { status: 401, headers });
  }

  let marketTelemetry: Awaited<ReturnType<typeof getLatestEAMarketTelemetry>> = null;
  if (identity.accountKey) {
    try {
      marketTelemetry = await getLatestEAMarketTelemetry(identity.clientId, identity.accountKey, symbol);
    } catch (error) {
      console.error('Macro v3 market telemetry lookup failed:', error);
      return NextResponse.json({ error: 'Market telemetry store unavailable; no execution decision can be verified.' }, { status: 503, headers });
    }
  }
  const telemetryAgeMs = marketTelemetry ? Date.now() - Date.parse(marketTelemetry.timestampUtc) : null;
  const marketTelemetryStatus = !identity.accountKey ? 'ACCOUNT_NOT_BOUND'
    : !marketTelemetry ? 'UNAVAILABLE'
      : telemetryAgeMs !== null && telemetryAgeMs >= -10_000 && telemetryAgeMs <= 30_000 ? 'FRESH' : 'STALE';

  const research = payload.research_context;
  const clearance = payload.execution_clearance;
  const evidenceVerified = research.point_in_time_integrity.status === 'VERIFIED';
  const calendarVerified = research.calendar_verified === true;
  const decision = resolveMacroDecision({
    researchAvailable: research.research_status === 'RESEARCH_CONTEXT_AVAILABLE',
    pointInTimeVerified: evidenceVerified,
    calendarVerified,
    killSwitchActive: clearance.kill_switch_active,
    eventLockoutActive: research.news_lockout_active || research.news_lockout,
    sovereignLockout: clearance.sovereign_shield_status === 'BLACK_SWAN_LOCKOUT',
    executionAuthorized: clearance.authorized,
    proposedDirection: direction,
    permittedDirection: clearance.direction,
    requestedRiskPct,
    riskCeilingPct: clearance.risk_limit_pct,
  });

  return NextResponse.json({
    schema_version: '3.0.0',
    generated_at_utc: payload.generated_at_utc,
    client_id: identity.clientId,
    symbol: payload.symbol,
    request: {
      proposed_direction: direction,
      requested_risk_pct: requestedRiskPct,
    },
    research_context: research,
    execution_clearance: {
      decision: decision.decision,
      risk_ceiling_pct: decision.riskCeilingPct,
      permitted_direction: clearance.direction,
      reason_codes: decision.reasonCodes,
      decision_scope: 'MACRO_GATE_ONLY',
    },
    data_integrity: {
      status: evidenceVerified && calendarVerified ? 'VERIFIED' : 'UNVERIFIED',
      point_in_time_status: research.point_in_time_integrity.status,
      calendar_verified: calendarVerified,
    },
    market_telemetry: {
      status: marketTelemetryStatus,
      source_quality: marketTelemetry?.sourceQuality ?? null,
      timestamp_utc: marketTelemetry?.timestampUtc ?? null,
      age_seconds: telemetryAgeMs === null ? null : Math.max(0, Math.round(telemetryAgeMs / 1000)),
      metrics: marketTelemetry?.metrics ?? null,
      decision_use: 'MONITORING_ONLY_UNTIL_INDEPENDENT_SOURCE_VERIFICATION',
    },
  }, { status: 200, headers });
}
