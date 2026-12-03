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
  const header = request.headers.get('authorization')?.trim() ?? '';
  const candidate = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return expected.length >= 32 && a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export async function getMt5AccountMarketIdentity(accountKey: string): Promise<Mt5AccountMarketIdentity | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('macrolinc_account_snapshots')
    .select('account_key,broker,server,account_mode,observed_at,received_at')
    .eq('account_key', accountKey).maybeSingle();
  if (error) throw error;
  return data as Mt5AccountMarketIdentity | null;
}
