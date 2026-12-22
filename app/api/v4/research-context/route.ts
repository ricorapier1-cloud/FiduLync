import { NextResponse } from 'next/server';
import { GET as getMacroContextV2 } from '@/app/api/v2/macro-context/route';
import { authenticateMacroApiClient } from '@/lib/macroApiAuth';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';
import {
  isValidEaIdentity,
  isValidResearchSymbol,
  MACROLYNC_EA_CONTRACT_VERSION,
  type MacroLyncResearchRequest,
} from '@/lib/eaIntegrationContract';
import { G8_PAIRS } from '@/lib/macro/dossierEngine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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


/** Backward-compatible read-only GET contract used by the existing MT5 research bridge. */
export async function GET(request: Request) {
  const response = await getMacroContextV2(request);
  if (!response.ok) return response;

  let payload: unknown;
  try {
    payload = await response.json() as unknown;
  } catch {
    return NextResponse.json(
      { error: 'Macro research response could not be decoded.' },
      { status: 502, headers },
    );
  }

  if (!isRecord(payload)
    || payload.schema_version !== '2.0.0'
    || typeof payload.generated_at_utc !== 'string'
    || typeof payload.symbol !== 'string'
    || !isRecord(payload.research_context)) {
    return NextResponse.json(
      { error: 'Macro research response failed the V4 distribution contract.' },
      { status: 502, headers },
    );
  }

  const generatedAt = Date.parse(payload.generated_at_utc);
  if (!Number.isFinite(generatedAt)) {
    return NextResponse.json(
      { error: 'Macro research timestamp is invalid.' },
      { status: 502, headers },
    );
  }

  return NextResponse.json({
    schema_version: '4.0.0',
    generated_at_utc: payload.generated_at_utc,
    generated_at_unix: Math.floor(generatedAt / 1000),
    symbol: payload.symbol,
    base: typeof payload.base === 'string' ? payload.base : null,
    quote: typeof payload.quote === 'string' ? payload.quote : null,
    research_context: payload.research_context,
  }, { status: 200, headers });
}

/**
 * Universal, authenticated research envelope.
 * The broker symbol is preserved exactly. A suffixed/non-standard symbol
 * receives research only when the client supplies an explicit canonical mapping.
 * This route never returns execution clearance or order instructions.
 */
export async function POST(request: Request) {
  let identity;
  try {
    identity = authenticate(request);
  } catch (error) {
    console.error('Universal EA authentication unavailable:', error);
    return NextResponse.json({ error: 'Authentication service unavailable.' }, { status: 503, headers });
  }
  if (!identity) {
    const configured = Boolean(process.env.MACRO_API_TOKEN?.trim() || process.env.MACRO_API_CLIENT_KEYS?.trim());
    return NextResponse.json({ error: configured ? 'Unauthorized universal EA request.' : 'Universal EA API is not configured.' }, {
      status: configured ? 401 : 503, headers,
    });
  }

  try {
    const rate = await consumeRequestRateLimit(request, `universal-ea-research:${identity.rateLimitKey}`, 30);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Universal EA research rate limit exceeded.' }, {
        status: 429, headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }
  } catch (error) {
    console.error('Universal EA rate limiter unavailable:', error);
    return NextResponse.json({ error: 'Request protection service unavailable.' }, { status: 503, headers });
  }

  const parsed = await readBoundedJson(request, 8_192);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: parsed.status, headers });
  const body = parsed.value as Partial<MacroLyncResearchRequest> & { research_symbol?: unknown };
  if (!isRecord(body)
    || body.contract_version !== MACROLYNC_EA_CONTRACT_VERSION
    || typeof body.request_id !== 'string'
    || !/^[A-Za-z0-9._:-]{1,128}$/.test(body.request_id)
    || typeof body.client_timestamp_utc !== 'string'
    || !body.client_timestamp_utc.endsWith('Z')
    || !Number.isFinite(Date.parse(body.client_timestamp_utc))
    || typeof body.symbol !== 'string'
    || !isValidResearchSymbol(body.symbol)
    || typeof body.platform !== 'string'
    || body.platform.trim().length < 1 || body.platform.length > 128
    || !isValidEaIdentity(body.ea)
    || body.ea.platform !== body.platform
    || (body.requested_features !== undefined && (!Array.isArray(body.requested_features)
      || body.requested_features.length > 32
      || !body.requested_features.every((item) => typeof item === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(item))))) {
    return NextResponse.json({ error: 'Request does not match MacroLync Universal EA Contract 1.0.0.' }, { status: 422, headers });
  }

  const clientTimestamp = Date.parse(body.client_timestamp_utc);
  const now = Date.now();
  if (clientTimestamp < now - 180_000 || clientTimestamp > now + 30_000) {
    return NextResponse.json({ error: 'Client timestamp is stale or too far in the future.' }, { status: 422, headers });
  }

  const explicitResearchSymbol = body.research_symbol;
  if (explicitResearchSymbol !== undefined && !isValidResearchSymbol(explicitResearchSymbol)) {
    return NextResponse.json({ error: 'research_symbol must be a valid explicit broker-to-research mapping.' }, { status: 422, headers });
  }
  const researchSymbol = typeof explicitResearchSymbol === 'string'
    ? explicitResearchSymbol.toUpperCase()
    : G8_PAIRS.includes(body.symbol.toUpperCase() as typeof G8_PAIRS[number])
      ? body.symbol.toUpperCase()
      : null;

  if (!researchSymbol || !G8_PAIRS.includes(researchSymbol as typeof G8_PAIRS[number])) {
    return NextResponse.json({
      contract_version: MACROLYNC_EA_CONTRACT_VERSION,
      request_id: body.request_id,
      generated_at_utc: new Date().toISOString(),
      symbol: body.symbol,
      research_symbol: null,
      status: 'UNAVAILABLE',
      research_context: null,
      data_integrity: { status: 'UNAVAILABLE', point_in_time_status: null, calendar_verified: null },
      authenticated_client_id: identity.clientId,
      limitations: ['NO_VERIFIED_RESEARCH_MAPPING_FOR_BROKER_SYMBOL'],
    }, { status: 200, headers });
  }

  const upstreamUrl = new URL(request.url);
  upstreamUrl.search = '';
  upstreamUrl.searchParams.set('symbol', researchSymbol);
  const upstreamRequest = new Request(upstreamUrl, { method: 'GET', headers: request.headers });
  const upstream = await getMacroContextV2(upstreamRequest);
  if (!upstream.ok) return upstream;

  let payload: unknown;
  try {
    payload = await upstream.json() as unknown;
  } catch {
    return NextResponse.json({ error: 'Macro research response could not be decoded.' }, { status: 502, headers });
  }
  if (!isRecord(payload)
    || payload.schema_version !== '2.0.0'
    || typeof payload.generated_at_utc !== 'string'
    || !isRecord(payload.research_context)) {
    return NextResponse.json({ error: 'Macro research response failed the universal distribution contract.' }, { status: 502, headers });
  }

  const research = payload.research_context;
  const pointInTime = isRecord(research.point_in_time_integrity)
    && typeof research.point_in_time_integrity.status === 'string'
    ? research.point_in_time_integrity.status : null;
  const calendarVerified = typeof research.calendar_verified === 'boolean' ? research.calendar_verified : null;
  const researchAvailable = research.research_status === 'RESEARCH_CONTEXT_AVAILABLE';
  const integrityVerified = pointInTime === 'VERIFIED' && calendarVerified === true;
  const limitations: string[] = [];
  if (!researchAvailable) limitations.push('MACRO_RESEARCH_CONTEXT_UNAVAILABLE');
  if (pointInTime !== 'VERIFIED') limitations.push('POINT_IN_TIME_INTEGRITY_NOT_VERIFIED');
  if (calendarVerified !== true) limitations.push('ECONOMIC_CALENDAR_NOT_VERIFIED');

  return NextResponse.json({
    contract_version: MACROLYNC_EA_CONTRACT_VERSION,
    request_id: body.request_id,
    generated_at_utc: payload.generated_at_utc,
    symbol: body.symbol,
    research_symbol: researchSymbol,
    status: !researchAvailable ? 'UNAVAILABLE' : integrityVerified ? 'AVAILABLE' : 'PARTIAL',
    research_context: research,
    data_integrity: {
      status: !researchAvailable ? 'UNAVAILABLE' : integrityVerified ? 'VERIFIED' : 'UNVERIFIED',
      point_in_time_status: pointInTime,
      calendar_verified: calendarVerified,
    },
    authenticated_client_id: identity.clientId,
    limitations,
  }, { status: 200, headers });
}
