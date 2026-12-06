import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COOKIE_NAME = '__Secure-macrolinc-kill-switch';
const COOKIE_MAX_AGE_SECONDS = 60 * 30;
const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' };

function validOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

function cookieToken(request: Request): string {
  const item = (request.headers.get('cookie') ?? '').split(';').map((value) => value.trim())
    .find((value) => value.startsWith(COOKIE_NAME + '='));
  if (!item) return '';
  try { return decodeURIComponent(item.slice(item.indexOf('=') + 1)); } catch { return ''; }
}

function authorized(candidate: string): boolean {
  const expected = process.env.MACRO_KILL_SWITCH_TOKEN?.trim() ?? '';
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return expected.length >= 32 && a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function cookie(value: string, maxAge: number): string {
  return COOKIE_NAME + '=' + encodeURIComponent(value)
    + '; Path=/api/v1; Max-Age=' + maxAge + '; HttpOnly; Secure; SameSite=Strict';
}

export async function GET(request: Request) {
  return NextResponse.json({ authenticated: authorized(cookieToken(request)) }, { status: 200, headers });
}

export async function POST(request: Request) {
  if (!validOrigin(request)) return NextResponse.json({ error: 'Same-origin session establishment is required.' }, { status: 403, headers });
  try {
    const limit = await consumeRequestRateLimit(request, 'macro-kill-switch-session', 10);
    if (!limit.allowed) return NextResponse.json({ error: 'Kill-switch session rate limit exceeded.' }, {
      status: 429, headers: { ...headers, 'Retry-After': String(limit.retryAfterSeconds) },
    });
  } catch (error) {
    console.error('Kill-switch session rate-limit service unavailable:', error);
    return NextResponse.json({ error: 'Kill-switch session security controls are unavailable.' }, { status: 503, headers });
  }

  const parsed = await readBoundedJson(request, 4_096);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: parsed.status, headers });
  if (typeof parsed.value !== 'object' || parsed.value === null || Array.isArray(parsed.value)
    || typeof (parsed.value as Record<string, unknown>).token !== 'string') {
    return NextResponse.json({ error: 'A valid kill-switch token is required.' }, { status: 400, headers });
  }
  const token = ((parsed.value as Record<string, unknown>).token as string).trim();
  if (token.length < 32 || token.length > 512 || !authorized(token)) {
    return NextResponse.json({ error: 'The supplied kill-switch token is invalid.' }, { status: 401, headers });
  }
  const response = NextResponse.json({ authenticated: true, expiresInSeconds: COOKIE_MAX_AGE_SECONDS }, { status: 200, headers });
  response.headers.append('Set-Cookie', cookie(token, COOKIE_MAX_AGE_SECONDS));
  return response;
}

export async function DELETE(request: Request) {
  if (!validOrigin(request)) return NextResponse.json({ error: 'Same-origin session termination is required.' }, { status: 403, headers });
  const response = NextResponse.json({ authenticated: false }, { status: 200, headers });
  response.headers.append('Set-Cookie', cookie('', 0));
  return response;
}
