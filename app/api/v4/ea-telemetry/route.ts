import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authenticateMacroApiClient } from '@/lib/macroApiAuth';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';
import { parseUniversalEaTelemetry } from '@/lib/universalEaTelemetry';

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

/**
 * Platform-neutral EA telemetry intake. It stores observations only.
 * No account passwords, broker credentials, order commands or trade permissions
 * are accepted by this endpoint.
 */
export async function POST(request: Request) {
  let identity;
  try {
    identity = authenticate(request);
  } catch (error) {
    console.error('Universal EA telemetry authentication unavailable:', error);
    return NextResponse.json({ error: 'Authentication service unavailable.' }, { status: 503, headers });
  }
  if (!identity) {
    const configured = Boolean(process.env.MACRO_API_TOKEN?.trim() || process.env.MACRO_API_CLIENT_KEYS?.trim());
    return NextResponse.json({ error: configured ? 'Unauthorized universal EA telemetry request.' : 'Universal EA API is not configured.' }, {
      status: configured ? 401 : 503, headers,
    });
  }

  try {
    const rate = await consumeRequestRateLimit(request, `universal-ea-telemetry:${identity.rateLimitKey}`, 60);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Universal EA telemetry rate limit exceeded.' }, {
        status: 429,
        headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }
  } catch (error) {
    console.error('Universal EA telemetry rate limiter unavailable:', error);
    return NextResponse.json({ error: 'Telemetry protection service unavailable.' }, { status: 503, headers });
  }

  const parsedBody = await readBoundedJson(request, 16_384);
  if (parsedBody.ok === false) {
    return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status, headers });
  }
  const parsed = parseUniversalEaTelemetry(parsedBody.value);
  if (parsed.ok === false) {
    return NextResponse.json({ error: parsed.error }, { status: 422, headers });
  }

  const telemetry = parsed.value;
  if (telemetry.ea.platform.length > 64) {
    return NextResponse.json({ error: 'EA platform identifier is too long.' }, { status: 422, headers });
  }
  const observedAt = Date.parse(telemetry.client_timestamp_utc);
  const now = Date.now();
  if (observedAt < now - 180_000 || observedAt > now + 30_000) {
    return NextResponse.json({ error: 'Client telemetry timestamp is stale or too far in the future.' }, { status: 422, headers });
  }

  // Store only a one-way, client-scoped account reference. Never persist account
  // passwords, investor passwords, API keys or the raw broker account identifier.
  const accountHashSecret = process.env.MACROLYNC_ACCOUNT_REFERENCE_HASH_KEY?.trim()
    || process.env.MACRO_API_TOKEN?.trim()
    || process.env.MACRO_API_CLIENT_KEYS?.trim();
  if (!accountHashSecret) {
    return NextResponse.json({ error: 'Account-reference hashing is not configured.' }, { status: 503, headers });
  }
  const accountReferenceHash = createHmac('sha256', accountHashSecret)
    .update(`${identity.clientId}:${telemetry.account.reference}`)
    .digest('hex');

  try {
    const { data, error } = await getSupabaseAdmin().rpc('macrolinc_ingest_universal_ea_telemetry', {
      p_client_id: identity.clientId,
      p_account_reference_hash: accountReferenceHash,
      p_payload: telemetry,
    });
    if (error) throw error;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Universal EA telemetry ingest returned an invalid response.');
    }
    const result = data as Record<string, unknown>;
    if (typeof result.instance_id !== 'string' || typeof result.snapshot_inserted !== 'boolean') {
      throw new Error('Universal EA telemetry ingest response failed its contract.');
    }
    if (!result.snapshot_inserted) {
      return NextResponse.json({
        status: 'DUPLICATE_IGNORED',
        request_id: telemetry.request_id,
        source_quality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      }, { status: 200, headers });
    }

    return NextResponse.json({
      status: 'TELEMETRY_ACCEPTED',
      contract_version: '1.0.0',
      request_id: telemetry.request_id,
      platform: telemetry.ea.platform,
      ea_id: telemetry.ea.ea_id,
      instance_id: result.instance_id,
      observed_at_utc: telemetry.client_timestamp_utc,
      source_quality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      mode: 'OBSERVATIONAL_ONLY',
    }, { status: 202, headers });
  } catch (error) {
    console.error('Universal EA telemetry persistence failed:', error);
    return NextResponse.json({ error: 'Universal EA telemetry could not be durably persisted.' }, { status: 503, headers });
  }
}

/** Read the authenticated client's latest telemetry per EA instance. */
export async function GET(request: Request) {
  const identity = authenticate(request);
  if (!identity) {
    const configured = Boolean(process.env.MACRO_API_TOKEN?.trim() || process.env.MACRO_API_CLIENT_KEYS?.trim());
    return NextResponse.json({ error: configured ? 'Unauthorized universal EA telemetry request.' : 'Universal EA API is not configured.' }, {
      status: configured ? 401 : 503, headers,
    });
  }

  try {
    const rate = await consumeRequestRateLimit(request, `universal-ea-telemetry-read:${identity.rateLimitKey}`, 60);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Universal EA telemetry read rate limit exceeded.' }, {
        status: 429,
        headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }
    const url = new URL(request.url);
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    const platform = url.searchParams.get('platform');
    const eaId = url.searchParams.get('ea_id');
    if (!Number.isInteger(limit) || limit < 1 || limit > 100
      || (platform !== null && (platform.trim().length < 1 || platform.length > 64))
      || (eaId !== null && (eaId.trim().length < 1 || eaId.length > 128))) {
      return NextResponse.json({ error: 'Invalid telemetry read filters.' }, { status: 400, headers });
    }

    const { data, error } = await getSupabaseAdmin().rpc('macrolinc_get_universal_ea_telemetry', {
      p_client_id: identity.clientId,
      p_limit: limit,
      p_platform: platform,
      p_ea_id: eaId,
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Universal EA telemetry query returned an invalid response.');

    const now = Date.now();
    const instances = data.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const row = item as Record<string, unknown>;
      const seen = typeof row.last_seen_at === 'string' ? Date.parse(row.last_seen_at) : Number.NaN;
      const ageSeconds = Number.isFinite(seen) ? Math.max(0, Math.floor((now - seen) / 1000)) : null;
      return {
        ...row,
        freshness: ageSeconds !== null && ageSeconds <= 60 ? 'FRESH' : 'STALE',
        age_seconds: ageSeconds,
      };
    }).filter((item): item is NonNullable<typeof item> => item !== null);

    return NextResponse.json({
      status: instances.length > 0 ? 'AVAILABLE' : 'UNAVAILABLE',
      source_quality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      mode: 'OBSERVATIONAL_ONLY',
      count: instances.length,
      instances,
    }, { status: 200, headers });
  } catch (error) {
    console.error('Universal EA telemetry read failed:', error);
    return NextResponse.json({ error: 'Universal EA telemetry store unavailable.' }, { status: 503, headers });
  }
}
