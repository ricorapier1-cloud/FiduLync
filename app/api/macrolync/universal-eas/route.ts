import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit } from '@/lib/serverRequestSecurity';
import { isAuthorizedMt5AccountRead } from '@/lib/mt5AccountAccess';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' };

/** Owner-only view across the user's registered platform-neutral EA instances. */
export async function GET(request: Request) {
  if (!isAuthorizedMt5AccountRead(request)) {
    return NextResponse.json({ error: 'A valid private account-read session is required.' }, { status: 401, headers });
  }
  try {
    const rate = await consumeRequestRateLimit(request, 'macrolinc-universal-ea-dashboard', 60);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Universal EA dashboard rate limit exceeded.' }, {
        status: 429, headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }
  } catch (error) {
    console.error('Universal EA dashboard rate limiter unavailable:', error);
    return NextResponse.json({ error: 'Dashboard protection service unavailable.' }, { status: 503, headers });
  }

  try {
    const { data, error } = await getSupabaseAdmin().rpc('macrolinc_get_universal_ea_telemetry', {
      p_client_id: null,
      p_limit: 100,
      p_platform: null,
      p_ea_id: null,
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Universal EA dashboard query returned an invalid response.');

    const now = Date.now();
    const instances = data.filter((item): item is Record<string, unknown> =>
      typeof item === 'object' && item !== null && !Array.isArray(item)).map((row) => {
      const seen = typeof row.last_seen_at === 'string' ? Date.parse(row.last_seen_at) : Number.NaN;
      const ageSeconds = Number.isFinite(seen) ? Math.max(0, Math.floor((now - seen) / 1000)) : null;
      return {
        ...row,
        freshness: ageSeconds !== null && ageSeconds <= 60 ? 'FRESH' : 'STALE',
        age_seconds: ageSeconds,
      };
    });

    return NextResponse.json({
      status: instances.length ? 'AVAILABLE' : 'UNAVAILABLE',
      mode: 'OBSERVATIONAL_ONLY',
      source_quality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      count: instances.length,
      instances,
    }, { status: 200, headers });
  } catch (error) {
    console.error('Universal EA dashboard query failed:', error);
    return NextResponse.json({ error: 'Universal EA telemetry store unavailable.' }, { status: 503, headers });
  }
}
