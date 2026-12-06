import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { consumeRequestRateLimit, readBoundedJson } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COOKIE_NAME = '__Secure-macrolinc-account-read';
const COOKIE_MAX_AGE_SECONDS = 60 * 60;
const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' };

function equalSecret(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function cookieValue(request: Request): string {
  const cookieHeader = request.headers.get('cookie') ?? '';
  for (const item of cookieHeader.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== COOKIE_NAME) continue;
    try { return decodeURIComponent(item.slice(separator + 1).trim()); } catch { return ''; }
  }
  return '';
}

function validOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function validReadToken(candidate: string): boolean {
  const expected = process.env.MT5_ACCOUNT_READ_TOKEN?.trim() ?? '';
  return expected.length >= 32 && equalSecret(candidate, expected);
}

function sessionCookie(value: string, maxAge: number): string {
  return COOKIE_NAME + '=' + encodeURIComponent(value)
    + '; Path=/api/v1; Max-Age=' + maxAge + '; HttpOnly; Secure; SameSite=Strict';
}

export async function GET(request: Request) {
  const authenticated = validReadToken(cookieValue(request));
  return NextResponse.json({ authenticated }, { status: 200, headers });
}

export async function POST(request: Request) {
  if (!validOrigin(request)) {
    return NextResponse.json({ error: 'Same-origin session establishment is required.' }, { status: 403, headers });
  }

  try {
    const rateLimit = await consumeRequestRateLimit(request, 'mt5-account-session', 10);
    if (!rateLimit.allowed) return NextResponse.json({ error: 'Account session rate limit exceeded.' }, {
      status: 429, headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
    });
  } catch (error) {
    console.error('Account session rate-limit service unavailable:', error);
    return NextResponse.json({ error: 'Account session security controls are unavailable.' }, { status: 503, headers });
  }

  const parsed = await readBoundedJson(request, 4_096);
  if (parsed.ok === false) return NextResponse.json({ error: parsed.error }, { status: parsed.status, headers });
  if (typeof parsed.value !== 'object' || parsed.value === null || Array.isArray(parsed.value)
    || typeof (parsed.value as Record<string, unknown>).token !== 'string') {
    return NextResponse.json({ error: 'A valid account-read token is required.' }, { status: 400, headers });
  }

  const token = ((parsed.value as Record<string, unknown>).token as string).trim();
  if (token.length < 32 || token.length > 512 || !validReadToken(token)) {
    return NextResponse.json({ error: 'The supplied account-read token is invalid.' }, { status: 401, headers });
  }

  const response = NextResponse.json({ authenticated: true, expiresInSeconds: COOKIE_MAX_AGE_SECONDS }, { status: 200, headers });
  response.headers.append('Set-Cookie', sessionCookie(token, COOKIE_MAX_AGE_SECONDS));
  return response;
}

export async function DELETE(request: Request) {
  if (!validOrigin(request)) {
    return NextResponse.json({ error: 'Same-origin session termination is required.' }, { status: 403, headers });
  }
  const response = NextResponse.json({ authenticated: false }, { status: 200, headers });
  response.headers.append('Set-Cookie', sessionCookie('', 0));
  return response;
}
