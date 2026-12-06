import { isAuthorizedMt5AccountRead } from '@/lib/mt5AccountAccess';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Authorization, Cookie' };
export async function GET(request: Request) {
  if (!isAuthorizedMt5AccountRead(request)) return NextResponse.json({ error: 'A valid private account-read token is required.' }, { status: 401, headers });
  try {
    const rateLimit = await consumeRequestRateLimit(request, 'mt5-account-read', 120);
    if (!rateLimit.allowed) return NextResponse.json({ error: 'Account-read rate limit exceeded.' }, {
      status: 429, headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
    });
    const supabase = getSupabaseAdmin();
    const { data: accounts, error: accountError } = await supabase.from('macrolinc_account_snapshots')
      .select('account_key,account_login,broker,server,currency,leverage,account_mode,balance,equity,margin,free_margin,margin_level,positions,observed_at,received_at')
      .order('received_at', { ascending: false }).limit(10);
    if (accountError) throw accountError;
    const keys = (accounts ?? []).map((item) => item.account_key);
    let deals: Record<string, unknown>[] = [];
    let totalDealCount: number | null = keys.length ? null : 0;
    if (keys.length) {
      const { data, error, count } = await supabase.from('macrolinc_account_deals')
        .select('account_key,deal_ticket,order_ticket,position_id,symbol,side,entry_type,volume,price,profit,commission,swap,fee,costs_verified,deal_time_server,magic,comment', { count: 'exact' })
        .in('account_key', keys).order('deal_time_server', { ascending: false }).limit(500);
      if (error) throw error;
      deals = (data ?? []) as Record<string, unknown>[];
      totalDealCount = count;
    }
    const historyCoverage = totalDealCount === null ? 'UNKNOWN' : totalDealCount > 500 ? 'TRUNCATED' : 'COMPLETE';
    const generatedAtUtc = new Date().toISOString();
    return NextResponse.json({
      status: accounts?.length ? 'CONNECTED' : 'AWAITING_FIRST_SYNC',
      generatedAtUtc,
      accounts: accounts ?? [],
      deals,
      totalDealCount,
      returnedDealCount: deals.length,
      historyCoverage,
    }, { status: 200, headers });

  } catch (error) {
    console.error('MT5 account read failed:', error);
    return NextResponse.json({ error: 'Private account data is temporarily unavailable.' }, { status: 503, headers });
  }
}
