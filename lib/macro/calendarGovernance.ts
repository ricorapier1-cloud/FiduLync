import type { EconomicCatalyst, MacroSnapshot } from '@/types/macro';

const REQUIRED_FORWARD_COVERAGE = ['USD', 'EUR', 'JPY', 'GBP', 'CHF'] as const;
const MAX_CALENDAR_AGE_MS = 10 * 24 * 60 * 60_000;
const REGION_CURRENCY: Record<string, string> = {
  US: 'USD', USA: 'USD', USD: 'USD', 'UNITED STATES': 'USD', EU: 'EUR', EUR: 'EUR', 'EURO AREA': 'EUR', EUROZONE: 'EUR',
  UK: 'GBP', GB: 'GBP', GBP: 'GBP', 'UNITED KINGDOM': 'GBP', JP: 'JPY', JPY: 'JPY', JAPAN: 'JPY',
  CH: 'CHF', CHF: 'CHF', SWITZERLAND: 'CHF', CA: 'CAD', CAD: 'CAD', CANADA: 'CAD',
  AU: 'AUD', AUD: 'AUD', NZ: 'NZD', NZD: 'NZD',
};

export type PairEventRisk = {
  calendarVerified: boolean;
  lockoutActive: boolean;
  reason: string | null;
  relevantEvents: EconomicCatalyst[];
  nextCatalyst: EconomicCatalyst | null;
  activeEvent: EconomicCatalyst | null;
  activeEventMinutesAway: number | null;
  activeEventWindowMinutes: number | null;
};

export function isForwardCalendarVerified(snapshot: MacroSnapshot, nowMs = Date.now()): boolean {
  const retrievedAt = snapshot.calendarRetrievedAtUtc ? Date.parse(snapshot.calendarRetrievedAtUtc) : NaN;
  const coverageEnd = snapshot.calendarCoverageEndUtc ? Date.parse(snapshot.calendarCoverageEndUtc) : NaN;
  return snapshot.calendarSource === 'provider'
    && Boolean(snapshot.calendarProvider)
    && Number.isFinite(retrievedAt)
    && retrievedAt <= nowMs + 30_000
    && nowMs - retrievedAt <= MAX_CALENDAR_AGE_MS
    && Number.isFinite(coverageEnd)
    && coverageEnd >= nowMs + 72 * 60 * 60_000
    && REQUIRED_FORWARD_COVERAGE.every((currency) => snapshot.calendarCoverageCurrencies?.includes(currency));
}

function eventWindowMinutes(event: EconomicCatalyst): number {
  return /\b(?:FOMC|NON[- ]?FARM|NFP|CONSUMER PRICE INDEX|\bCPI\b)\b/i.test(event.title) ? 45 : 30;
}

export function evaluatePairEventRisk(
  snapshot: MacroSnapshot,
  symbol: string,
  nowMs = Date.now(),
): PairEventRisk {
  const calendarVerified = isForwardCalendarVerified(snapshot, nowMs);
  if (!calendarVerified) {
    return {
      calendarVerified: false,
      lockoutActive: true,
      reason: 'ALL_CALENDAR_ADAPTERS_FAILED_AND_VERIFIED_FORWARD_CACHE_EXPIRED',
      relevantEvents: [],
      nextCatalyst: null,
      activeEvent: null,
      activeEventMinutesAway: null,
      activeEventWindowMinutes: null,
    };
  }

  const normalized = symbol.trim().toUpperCase();
  const base = normalized === 'XAUUSD' ? 'USD' : normalized.slice(0, 3);
  const quote = normalized === 'XAUUSD' ? 'USD' : normalized.slice(3, 6);
  const relevantCurrencies = new Set([base, quote]);
  const relevantEvents = snapshot.catalysts.filter((event) =>
    event.impact === 'High' && relevantCurrencies.has(REGION_CURRENCY[event.region] ?? event.region));

  const active = relevantEvents
    .map((event) => ({ event, minutes: (Date.parse(event.scheduledAt) - nowMs) / 60_000, window: eventWindowMinutes(event) }))
    .filter((item) => Number.isFinite(item.minutes) && Math.abs(item.minutes) <= item.window)
    .sort((left, right) => Math.abs(left.minutes) - Math.abs(right.minutes))[0];
  const next = relevantEvents
    .filter((event) => Date.parse(event.scheduledAt) >= nowMs)
    .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt))[0] ?? null;

  return {
    calendarVerified: true,
    lockoutActive: Boolean(active),
    reason: active ? 'VERIFIED_HIGH_IMPACT_PAIR_CURRENCY_EVENT_WITHIN_BLACKOUT' : null,
    relevantEvents,
    nextCatalyst: next,
    activeEvent: active?.event ?? null,
    activeEventMinutesAway: active?.minutes ?? null,
    activeEventWindowMinutes: active?.window ?? null,
  };
}
