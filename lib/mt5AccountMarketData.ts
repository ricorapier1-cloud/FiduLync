import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

export type Mt5AccountQuote = {
  symbol: string;
  bid: number;
  ask: number;
  quote_time: string;
  spread_points: number;
  digits: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export async function getMt5AccountQuotes(accountKey: string): Promise<Mt5AccountQuote[]> {
  const { data, error } = await getSupabaseAdmin()
    .from('macrolinc_market_quotes')
    .select('symbol,bid,ask,quote_time,spread_points,digits')
    .eq('account_key', accountKey)
    .order('quote_time', { ascending: false })
    .limit(32);
  if (error) throw new Error(`Could not read MT5 account quotes: ${error.message}`);

  const quotes: Mt5AccountQuote[] = [];
  for (const row of data ?? []) {
    if (!isRecord(row)) throw new Error('MT5 account quote row has an invalid shape.');
    const bid = asFiniteNumber(row.bid);
    const ask = asFiniteNumber(row.ask);
    const spreadPoints = asFiniteNumber(row.spread_points);
    const digits = asFiniteNumber(row.digits);
    if (typeof row.symbol !== 'string' || !/^[A-Z]{6}$/.test(row.symbol)
      || typeof row.quote_time !== 'string' || !Number.isFinite(Date.parse(row.quote_time))
      || bid === null || bid <= 0 || ask === null || ask < bid
      || spreadPoints === null || spreadPoints < 0
      || digits === null || !Number.isInteger(digits) || digits < 0 || digits > 12) {
      throw new Error('MT5 account quote row contains invalid broker market data.');
    }
    quotes.push({ symbol: row.symbol, bid, ask, quote_time: row.quote_time, spread_points: spreadPoints, digits });
  }
  return quotes;
}
