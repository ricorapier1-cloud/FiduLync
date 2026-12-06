import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getGlobalKillSwitchState } from '@/lib/quant/globalKillSwitch';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, private',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization, Cookie',
};

function validOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

function isAuthorized(request: Request): boolean {
  const expected = process.env.MACRO_KILL_SWITCH_TOKEN?.trim() ?? '';
  if (expected.length < 32) return false;
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const cookieItem = (request.headers.get('cookie') ?? '').split(';').map((item) => item.trim())
    .find((item) => item.startsWith('__Secure-macrolinc-kill-switch='));
  let cookieToken = '';
  if (cookieItem) {
    try { cookieToken = decodeURIComponent(cookieItem.slice(cookieItem.indexOf('=') + 1)); } catch { cookieToken = ''; }
  }
  return [bearer, cookieToken].some((candidate) => {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'A valid private kill-switch token is required.' }, { status: 401, headers });
  }
  try {
    const rateLimit = await consumeRequestRateLimit(request, 'macro-kill-switch-read', 60);
    if (!rateLimit.allowed) return NextResponse.json({ error: 'Kill-switch read rate limit exceeded.' }, {
      status: 429, headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
    });
    return NextResponse.json(await getGlobalKillSwitchState(), { status: 200, headers });
  } catch (error) {
    console.error('Global kill-switch state lookup failed:', error);
    return NextResponse.json({ error: 'Global kill-switch state is unavailable; governance remains locked.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const hasSessionCookie = (request.headers.get('cookie') ?? '').includes('__Secure-macrolinc-kill-switch=');
  if (hasSessionCookie && !validOrigin(request)) {
    return NextResponse.json({ error: 'Same-origin kill-switch control is required.' }, { status: 403, headers });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'A valid private kill-switch token is required.' }, { status: 401, headers });
  }
  let rateLimit: { allowed: boolean; retryAfterSeconds: number };
  try {
    rateLimit = await consumeRequestRateLimit(request, 'macro-kill-switch-write', 10);
  } catch (error) {
    console.error('Kill-switch rate-limit service unavailable:', error);
    return NextResponse.json({ error: 'Kill-switch security controls are unavailable.' }, { status: 503, headers });
  }
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Kill-switch update rate limit exceeded.' }, {
    status: 429, headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
  });

  const parsed = await readBoundedJson(request, 4_096);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: parsed.status, headers });
  const body = parsed.value;
  if (!isRecord(body) || typeof body.enabled !== 'boolean'
    || (body.reason !== undefined
      && (typeof body.reason !== 'string' || body.reason.length > 240))) {
    return NextResponse.json({ error: 'Require enabled:boolean and an optional reason of at most 240 characters.' }, { status: 422, headers });
  }
  const reason = body.enabled ? 'MANUAL_GLOBAL_KILL_SWITCH'
    : typeof body.reason === 'string' ? body.reason.trim() || 'MANUALLY_CLEARED' : 'MANUALLY_CLEARED';
  try {
    const { error } = await getSupabaseAdmin().from('macrolinc_governance_controls')
      .upsert({
        control_key: 'global_kill_switch',
        enabled: body.enabled,
        reason,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'control_key' });
    if (error) throw error;
    return NextResponse.json(await getGlobalKillSwitchState(), { status: 200, headers });
  } catch (error) {
    console.error('Global kill-switch update failed:', error);
    return NextResponse.json({ error: 'Global kill-switch update failed; governance remains locked.' }, { status: 503, headers });
  }
}
