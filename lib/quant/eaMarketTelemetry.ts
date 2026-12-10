import { G8_PAIRS } from '../macro/supportedSymbols.ts';

export type EAMarketTelemetryMetrics = {
  atrRatio: number;
  realizedRangeRatio: number;
  volatilityZ: number;
  spreadRatio: number;
  spreadRobustZ: number;
  tickGapSeconds: number;
  expectedTickGapSeconds: number;
  usdImpulseZ: number;
  crossPairDislocationBps: number;
  crossPairDislocationZ: number;
  trendSlopeInflection: boolean;
  dailyLossPct: number;
  hwmDrawdownPct: number;
  marginUsagePct: number;
  fiveMinuteDrawdownVelocityPct: number;
};

export type ParsedEAMarketTelemetry = {
  symbol: string;
  timestampUtc: string;
  metrics: EAMarketTelemetryMetrics;
};

const numericBounds: Record<Exclude<keyof EAMarketTelemetryMetrics, 'trendSlopeInflection'>, [number, number]> = {
  atrRatio: [0, 20],
  realizedRangeRatio: [0, 50],
  volatilityZ: [-20, 20],
  spreadRatio: [0, 100],
  spreadRobustZ: [-20, 50],
  tickGapSeconds: [0, 3600],
  expectedTickGapSeconds: [0.001, 3600],
  usdImpulseZ: [-20, 20],
  crossPairDislocationBps: [-10000, 10000],
  crossPairDislocationZ: [-20, 20],
  dailyLossPct: [0, 100],
  hwmDrawdownPct: [0, 100],
  marginUsagePct: [0, 1000],
  fiveMinuteDrawdownVelocityPct: [0, 100],
};

export function parseEAMarketTelemetry(
  value: unknown,
  nowMs = Date.now(),
): { ok: true; value: ParsedEAMarketTelemetry } | { ok: false; error: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: 'Payload must be a JSON object.' };
  }
  const body = value as Record<string, unknown>;
  const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
  if (!G8_PAIRS.includes(symbol as typeof G8_PAIRS[number])) {
    return { ok: false, error: 'Unsupported symbol.' };
  }

  const timestampUtc = typeof body.timestampUtc === 'string' ? body.timestampUtc.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(timestampUtc)) {
    return { ok: false, error: 'timestampUtc must be an ISO-8601 UTC timestamp ending in Z.' };
  }
  const timestampMs = Date.parse(timestampUtc);
  const ageMs = nowMs - timestampMs;
  if (!Number.isFinite(timestampMs) || ageMs > 30_000 || ageMs < -10_000) {
    return { ok: false, error: 'Telemetry timestamp is stale or too far in the future.' };
  }

  if (typeof body.metrics !== 'object' || body.metrics === null || Array.isArray(body.metrics)) {
    return { ok: false, error: 'metrics must be a complete telemetry object.' };
  }
  const raw = body.metrics as Record<string, unknown>;
  const metrics = {} as EAMarketTelemetryMetrics;
  for (const [key, [minimum, maximum]] of Object.entries(numericBounds) as Array<[keyof typeof numericBounds, [number, number]]>) {
    const item = raw[key];
    if (typeof item !== 'number' || !Number.isFinite(item) || item < minimum || item > maximum) {
      return { ok: false, error: `metrics.${key} must be a finite number between ${minimum} and ${maximum}.` };
    }
    metrics[key] = item;
  }
  if (typeof raw.trendSlopeInflection !== 'boolean') {
    return { ok: false, error: 'metrics.trendSlopeInflection must be a boolean.' };
  }
  metrics.trendSlopeInflection = raw.trendSlopeInflection;

  return {
    ok: true,
    value: {
      symbol,
      timestampUtc: new Date(timestampMs).toISOString(),
      metrics,
    },
  };
}
