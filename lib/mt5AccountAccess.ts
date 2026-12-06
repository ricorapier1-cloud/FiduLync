import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/serverSupabase';

export type Mt5AccountMarketIdentity = {
  account_key: string;
  broker: string | null;
  server: string;
  account_mode: 'REAL' | 'DEMO' | 'CONTEST' | 'UNKNOWN';
  observed_at: string;
  received_at: string;
};

export function isAuthorizedMt5AccountRead(request: Request): boolean {
  const expected = process.env.MT5_ACCOUNT_READ_TOKEN?.trim() ?? '';
  if (expected.length < 32) return false;

  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const cookieHeader = request.headers.get('cookie') ?? '';
  const sessionCookie = cookieHeader.split(';').map((item) => item.trim())
    .find((item) => item.startsWith('__Secure-macrolinc-account-read='));
  let cookieToken = '';
  if (sessionCookie) {
    try { cookieToken = decodeURIComponent(sessionCookie.slice(sessionCookie.indexOf('=') + 1)); } catch { cookieToken = ''; }
  }

  return [bearer, cookieToken].some((candidate) => {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
  });
}

export async function getMt5AccountMarketIdentity(accountKey: string): Promise<Mt5AccountMarketIdentity | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('macrolinc_account_snapshots')
    .select('account_key,broker,server,account_mode,observed_at,received_at')
    .eq('account_key', accountKey).maybeSingle();
  if (error) throw error;
  return data as Mt5AccountMarketIdentity | null;
}
