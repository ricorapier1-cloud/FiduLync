import { NextResponse } from 'next/server';
import { getLatestMT5Heartbeat } from '@/lib/quant/mt5Heartbeat';
import { isAuthorizedMt5AccountRead } from '@/lib/mt5AccountAccess';
import { getMt5AccountQuotes } from '@/lib/mt5AccountMarketData';
import { consumeRequestRateLimit } from '@/lib/serverRequestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, private',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization, Cookie',
};

export async function GET(request: Request) {
  if (!isAuthorizedMt5AccountRead(request)) {
    return NextResponse.json({
      authStatus: 'INVALID TOKEN', status: 'UNAUTHORIZED', lastHeartbeatUtc: null, heartbeatAgeSeconds: null,
      connectedBroker: null, connectedBrokerServer: null, accountEquity: null, accountBalance: null,
      liveSpread: null, spreadPoints: null, spreadSymbol: null,
      activeSpreadPoints: null, activeSpreadSymbol: null, floatingPnl: null, exposureByCurrency: null,
      dailyTradeCount: null, dailyLossCount: null,
      openCurrencyLegs: null,
      dailyLossLimit: 2, heartbeatFresh: false, governanceVerified: false, reason: 'The supplied read token is invalid.',
    }, { status: 401, headers });
  }

  try {
    const rateLimit = await consumeRequestRateLimit(request, 'mt5-status-read', 60);
    if (!rateLimit.allowed) return NextResponse.json({ error: 'MT5 status rate limit exceeded.' }, {
      status: 429, headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
    });
    const accountKey = new URL(request.url).searchParams.get('accountKey')?.trim() || undefined;
    const heartbeat = await getLatestMT5Heartbeat(accountKey, true);
    if (!heartbeat) {
      return NextResponse.json({
        authStatus: 'VERIFIED',
        status: 'AWAITING_HEARTBEAT',
        lastHeartbeatUtc: null,
        heartbeatAgeSeconds: null,
        connectedBroker: null,
        connectedBrokerServer: null,
        accountEquity: null,
        accountBalance: null,
        liveSpread: null,
        spreadPoints: null,
        spreadSymbol: null,
        activeSpreadPoints: null,
        activeSpreadSymbol: null,
        floatingPnl: null,
        exposureByCurrency: null,
        openCurrencyLegs: null,
        dailyTradeCount: null,
        dailyLossCount: null,
        dailyLossLimit: 2,
        dailyStatsTimeBasis: null,
        heartbeatFresh: false,
        governanceVerified: false,
        reason: accountKey
          ? 'No fresh heartbeat exists for the selected MT5 account.'
          : 'No unambiguous fresh MT5 heartbeat exists. Select an account if multiple terminals are connected.',
      }, { status: 200, headers });
    }

    const heartbeatAgeSeconds = Math.max(0, Math.floor(heartbeat.ageMs / 1000));
    const quotes = await getMt5AccountQuotes(heartbeat.accountKey).catch((error) => {
      console.warn('MT5 status quote lookup unavailable:', error);
      return [];
    });
    const now = Date.now();
    const quote = quotes.find((item) => {
      const age = now - Date.parse(item.quote_time);
      return Number.isFinite(age) && age >= -30_000 && age <= 30_000
        && Number.isFinite(item.bid) && item.bid > 0
        && Number.isFinite(item.ask) && item.ask > item.bid;
    }) ?? null;
    const liveSpread = quote ? Number((quote.ask - quote.bid).toFixed(quote.digits)) : null;

    return NextResponse.json({
      authStatus: 'VERIFIED',
      status: heartbeat.fresh ? 'CONNECTED' : 'STALE_HEARTBEAT',
      lastHeartbeatUtc: heartbeat.timestampUtc,
      heartbeatReceivedAtUtc: heartbeat.receivedAtUtc,
      heartbeatAgeSeconds,
      heartbeatFresh: heartbeat.fresh,
      connectedBroker: heartbeat.broker,
      connectedBrokerServer: heartbeat.server,
      accountLogin: heartbeat.login,
      accountEquity: heartbeat.accountEquity,
      accountBalance: heartbeat.accountBalance,
      liveSpread,
      spreadPoints: heartbeat.activeSpreadPoints ?? quote?.spread_points ?? null,
      spreadSymbol: heartbeat.activeSpreadSymbol ?? quote?.symbol ?? null,
      activeSpreadPoints: heartbeat.activeSpreadPoints,
      activeSpreadSymbol: heartbeat.activeSpreadSymbol,
      floatingPnl: heartbeat.floatingPnl,
      exposureByCurrency: heartbeat.exposureByCurrency,
      openCurrencyLegs: heartbeat.openCurrencyLegs,
      dailyTradeCount: heartbeat.dailyClosedTrades,
      dailyLossCount: heartbeat.dailyLosses,
      dailyLossLimit: 2,
      dailyStatsTimeBasis: heartbeat.dailyStatsTimeBasis,
      governanceVerified: heartbeat.governanceVerified,
      rollingSevenDayDrawdownPct: heartbeat.rollingSevenDayDrawdownPct,
      drawdownSampleCount: heartbeat.drawdownSampleCount,
      reason: heartbeat.fresh ? null : 'MT5 heartbeat is stale; account telemetry cannot be treated as live.',
    }, { status: 200, headers });
  } catch (error) {
    console.error('MT5 status handshake failed:', error);
    return NextResponse.json({
      authStatus: 'VERIFIED', status: 'UNAVAILABLE', lastHeartbeatUtc: null, heartbeatAgeSeconds: null,
      connectedBroker: null, connectedBrokerServer: null, accountEquity: null, accountBalance: null,
      liveSpread: null, spreadPoints: null, spreadSymbol: null,
      activeSpreadPoints: null, activeSpreadSymbol: null, floatingPnl: null, exposureByCurrency: null,
      dailyTradeCount: null, dailyLossCount: null,
      openCurrencyLegs: null,
      dailyLossLimit: 2, heartbeatFresh: false, governanceVerified: false,
      reason: 'MT5 status service is temporarily unavailable.',
    }, { status: 503, headers });
  }
}
