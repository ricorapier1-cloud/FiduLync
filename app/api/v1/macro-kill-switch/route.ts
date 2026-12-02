import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getGlobalKillSwitchState } from '@/lib/quant/globalKillSwitch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, private',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization',
};

function isAuthorized(request: Request): boolean {
  const expected = process.env.MACRO_KILL_SWITCH_TOKEN?.trim() ?? '';
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const candidate = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return expected.length >= 32 && a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'A valid private kill-switch token is required.' }, { status: 401, headers });
  }
  try {
    return NextResponse.json(await getGlobalKillSwitchState(), { status: 200, headers });
  } catch (error) {
    console.error('Global kill-switch state lookup failed:', error);
    return NextResponse.json({ error: 'Global kill-switch state is unavailable; governance remains locked.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'A valid private kill-switch token is required.' }, { status: 401, headers });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400, headers });
  }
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
