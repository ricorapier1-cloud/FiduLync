import type { EconomicCatalyst, MacroSnapshot } from '@/types/macro';

const REQUIRED_FORWARD_COVERAGE = ['USD', 'EUR', 'JPY', 'GBP', 'CHF'] as const;
const MAX_CALENDAR_AGE_MS = 15 * 60_000;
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
  lockoutUntilUtc: string | null;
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

function configuredWindowMinutes(name: string, defaultValue: number): number {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 240 ? parsed : defaultValue;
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
      lockoutUntilUtc: null,
    };
  }

  const normalized = symbol.trim().toUpperCase();
  const base = normalized === 'XAUUSD' ? 'USD' : normalized.slice(0, 3);
  const quote = normalized === 'XAUUSD' ? 'USD' : normalized.slice(3, 6);
  const relevantCurrencies = new Set([base, quote]);
  const relevantEvents = snapshot.catalysts.filter((event) =>
    event.impact === 'High' && relevantCurrencies.has(REGION_CURRENCY[event.region] ?? event.region));
  const preReleaseMinutes = configuredWindowMinutes('MACRO_EVENT_PRE_RELEASE_MINUTES', 45);
  const postReleaseMinutes = configuredWindowMinutes('MACRO_EVENT_POST_RELEASE_MINUTES', 30);

  const activeEvents = relevantEvents
    .map((event) => ({ event, scheduledTime: Date.parse(event.scheduledAt) }))
    .map((item) => ({ ...item, minutes: (item.scheduledTime - nowMs) / 60_000 }))
    .filter((item) => Number.isFinite(item.scheduledTime)
      && item.minutes <= preReleaseMinutes && item.minutes >= -postReleaseMinutes);
  const active = [...activeEvents].sort((left, right) => Math.abs(left.minutes) - Math.abs(right.minutes))[0];
  const lockoutEndMs = activeEvents.reduce(
    (latest, item) => Math.max(latest, item.scheduledTime + postReleaseMinutes * 60_000),
    Number.NEGATIVE_INFINITY,
  );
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
    activeEventWindowMinutes: active ? (active.minutes >= 0 ? preReleaseMinutes : postReleaseMinutes) : null,
    lockoutUntilUtc: Number.isFinite(lockoutEndMs) ? new Date(lockoutEndMs).toISOString() : null,
  };
}
