import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, private, max-age=0',
  'Pragma': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization',
};

function isAuthorized(request: Request): boolean {
  const expected = process.env.MT5_ACCOUNT_READ_TOKEN?.trim() ?? '';
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const candidate = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const left = Buffer.from(candidate, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return expected.length >= 32 && left.length >= 32
    && left.length === right.length && timingSafeEqual(left, right);
}

function finite(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    const configured = (process.env.MT5_ACCOUNT_READ_TOKEN?.trim().length ?? 0) >= 32;
    return NextResponse.json({
      tokenAuthStatus: configured ? 'INVALID TOKEN' : 'READ_TOKEN_NOT_CONFIGURED',
      error: configured ? 'Invalid MT5 account-read token.' : 'MT5 account-read authentication is not configured.',
    }, { status: configured ? 401 : 503, headers });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: heartbeat, error: heartbeatError } = await supabase
      .from('macrolinc_mt5_heartbeat_history')
      .select('account_key,login,server,broker,account_equity,account_balance,daily_closed_trades,daily_losses,live_broker_spread,spread_symbol,timestamp_utc,received_at')
      .order('timestamp_utc', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (heartbeatError) throw heartbeatError;

    let accountQuery = supabase.from('macrolinc_account_snapshots')
      .select('account_key,broker,server,currency,balance,equity,received_at,account_mode');
    if (heartbeat?.account_key) accountQuery = accountQuery.eq('account_key', heartbeat.account_key);
    const { data: account, error: accountError } = await accountQuery
      .order('received_at', { ascending: false }).limit(1).maybeSingle();
    if (accountError) throw accountError;

    const nowMs = Date.now();
    const heartbeatMs = heartbeat?.timestamp_utc ? Date.parse(heartbeat.timestamp_utc) : NaN;
    const ageSeconds = Number.isFinite(heartbeatMs) ? Math.max(0, Math.floor((nowMs - heartbeatMs) / 1000)) : null;
    const fresh = ageSeconds !== null && ageSeconds <= 120 && heartbeatMs <= nowMs + 30_000;
    return NextResponse.json({
      tokenAuthStatus: 'VERIFIED',
      connectionStatus: !heartbeat ? 'AWAITING_HEARTBEAT' : fresh ? 'LIVE' : 'STALE',
      lastHeartbeatUtc: Number.isFinite(heartbeatMs) ? new Date(heartbeatMs).toISOString() : null,
      heartbeatAgeSeconds: ageSeconds,
      broker: heartbeat?.broker ?? account?.broker ?? null,
      brokerServer: heartbeat?.server ?? account?.server ?? null,
      accountMode: account?.account_mode ?? null,
      accountCurrency: account?.currency ?? null,
      accountEquity: finite(heartbeat?.account_equity) ?? finite(account?.equity),
      accountBalance: finite(heartbeat?.account_balance) ?? finite(account?.balance),
      liveSpread: finite(heartbeat?.live_broker_spread),
      spreadSymbol: heartbeat?.spread_symbol ?? null,
      dailyTradeCount: Number.isSafeInteger(heartbeat?.daily_closed_trades) ? heartbeat.daily_closed_trades : null,
      dailyLossCount: Number.isSafeInteger(heartbeat?.daily_losses) ? heartbeat.daily_losses : null,
      dailyTradeLimit: 2,
      dailyStatsTimeBasis: heartbeat ? 'BROKER_SERVER_DAY' : null,
      accountReceivedAtUtc: account?.received_at ?? null,
      generatedAtUtc: new Date(nowMs).toISOString(),
      dataFreshness: fresh ? 'LIVE' : heartbeat ? 'STALE' : 'UNAVAILABLE',
    }, { status: 200, headers });
  } catch (error) {
    console.error('MT5 status read failed:', error);
    return NextResponse.json({
      tokenAuthStatus: 'VERIFIED',
      connectionStatus: 'UNAVAILABLE',
      error: 'MT5 status telemetry could not be read from the private database.',
    }, { status: 503, headers });
  }
}
