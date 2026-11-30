import type { EconomicCatalyst, MacroSnapshot } from '@/types/macro';

const REGION_BY_CURRENCY: Record<string, string> = {
  USD: 'US', EUR: 'EU', JPY: 'JP', GBP: 'UK', CHF: 'CH',
  AUD: 'AU', CAD: 'CA', NZD: 'NZ',
};

export type PairCalendarRisk = {
  verified: boolean;
  lockoutActive: boolean;
  status: 'VERIFIED_CLEAR' | 'VERIFIED_EVENT_LOCKOUT' | 'CALENDAR_UNVERIFIED';
  nextCatalyst: EconomicCatalyst | null;
  minutesAway: number | null;
  lockoutWindowMinutes: number | null;
  provider: string | null;
  retrievedAtUtc: string | null;
  coverageEndUtc: string | null;
};

export function isForwardCalendarVerified(snapshot: MacroSnapshot, nowMs = Date.now()): boolean {
  const retrieved = snapshot.calendarRetrievedAtUtc ? Date.parse(snapshot.calendarRetrievedAtUtc) : NaN;
  const coverageEnd = snapshot.calendarCoverageEndUtc ? Date.parse(snapshot.calendarCoverageEndUtc) : NaN;
  const age = nowMs - retrieved;
  return snapshot.calendarSource === 'provider'
    && Boolean(snapshot.calendarProvider)
    && Number.isFinite(retrieved)
    && age >= -30_000
    && age <= 6 * 24 * 60 * 60_000
    && Number.isFinite(coverageEnd)
    && coverageEnd >= nowMs + 72 * 60 * 60_000;
}

function eventWindowMinutes(event: EconomicCatalyst): number {
  return /FOMC|NON.?FARM|NFP|CPI|CONSUMER PRICE/i.test(event.title) ? 45 : 30;
}

export function getPairCalendarRisk(snapshot: MacroSnapshot, symbol: string, nowMs = Date.now()): PairCalendarRisk {
  const verified = isForwardCalendarVerified(snapshot, nowMs);
  const currencies = [symbol.slice(0, 3), symbol.slice(3, 6)];
  const regions = new Set(currencies.map((currency) => REGION_BY_CURRENCY[currency]).filter(Boolean));
  const relevant = verified
    ? snapshot.catalysts.filter((event) => event.impact === 'High' && regions.has(event.region)
      && Number.isFinite(Date.parse(event.scheduledAt)))
    : [];
  const ranked = relevant.map((event) => ({
    event,
    minutes: (Date.parse(event.scheduledAt) - nowMs) / 60_000,
    window: eventWindowMinutes(event),
  })).sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes));
  const active = ranked.find((item) => Math.abs(item.minutes) <= item.window);
  const nearest = ranked.find((item) => item.minutes >= 0) ?? ranked[0];
  const lockoutActive = !verified || Boolean(active);
  return {
    verified,
    lockoutActive,
    status: !verified ? 'CALENDAR_UNVERIFIED' : active ? 'VERIFIED_EVENT_LOCKOUT' : 'VERIFIED_CLEAR',
    nextCatalyst: active?.event ?? nearest?.event ?? null,
    minutesAway: active?.minutes ?? nearest?.minutes ?? null,
    lockoutWindowMinutes: active?.window ?? nearest?.window ?? null,
    provider: verified ? snapshot.calendarProvider ?? null : null,
    retrievedAtUtc: verified ? snapshot.calendarRetrievedAtUtc ?? null : null,
    coverageEndUtc: verified ? snapshot.calendarCoverageEndUtc ?? null : null,
  };
}
