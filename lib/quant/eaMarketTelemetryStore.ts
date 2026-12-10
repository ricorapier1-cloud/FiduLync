import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';
import type { EAMarketTelemetryMetrics } from '@/lib/quant/eaMarketTelemetry';

export type StoredEAMarketTelemetry = {
  clientId: string;
  accountKey: string;
  symbol: string;
  timestampUtc: string;
  receivedAtUtc: string;
  sourceQuality: 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED';
  metrics: EAMarketTelemetryMetrics;
};

export async function getLatestEAMarketTelemetry(
  clientId: string,
  accountKey: string,
  symbol: string,
): Promise<StoredEAMarketTelemetry | null> {
  const { data, error } = await getSupabaseAdmin()
    .from('macrolinc_ea_market_telemetry')
    .select('client_id,account_key,symbol,timestamp_utc,received_at,source_quality,atr_ratio,realized_range_ratio,volatility_z,spread_ratio,spread_robust_z,tick_gap_seconds,expected_tick_gap_seconds,usd_impulse_z,cross_pair_dislocation_bps,cross_pair_dislocation_z,trend_slope_inflection,daily_loss_pct,hwm_drawdown_pct,margin_usage_pct,five_minute_drawdown_velocity_pct')
    .eq('client_id', clientId)
    .eq('account_key', accountKey)
    .eq('symbol', symbol)
    .order('timestamp_utc', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`EA market telemetry read failed: ${error.message}`);
  if (!data) return null;

  return {
    clientId: data.client_id,
    accountKey: data.account_key,
    symbol: data.symbol,
    timestampUtc: data.timestamp_utc,
    receivedAtUtc: data.received_at,
    sourceQuality: data.source_quality,
    metrics: {
      atrRatio: Number(data.atr_ratio),
      realizedRangeRatio: Number(data.realized_range_ratio),
      volatilityZ: Number(data.volatility_z),
      spreadRatio: Number(data.spread_ratio),
      spreadRobustZ: Number(data.spread_robust_z),
      tickGapSeconds: Number(data.tick_gap_seconds),
      expectedTickGapSeconds: Number(data.expected_tick_gap_seconds),
      usdImpulseZ: Number(data.usd_impulse_z),
      crossPairDislocationBps: Number(data.cross_pair_dislocation_bps),
      crossPairDislocationZ: Number(data.cross_pair_dislocation_z),
      trendSlopeInflection: data.trend_slope_inflection,
      dailyLossPct: Number(data.daily_loss_pct),
      hwmDrawdownPct: Number(data.hwm_drawdown_pct),
      marginUsagePct: Number(data.margin_usage_pct),
      fiveMinuteDrawdownVelocityPct: Number(data.five_minute_drawdown_velocity_pct),
    },
  };
}
