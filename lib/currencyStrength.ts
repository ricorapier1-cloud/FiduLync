import type { MacroSnapshot } from '@/types/macro';
import { getEightCurrencyConviction } from '@/lib/macro/convictionEngine';

export const MAJOR_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'SEK', 'NOK'] as const;
export type MajorCurrency = (typeof MAJOR_CURRENCIES)[number];
export type CurrencyStrength = { currency: MajorCurrency; score: number };

/**
 * UI-compatible projection of the institutional conviction engine.
 * Incomplete currencies are omitted here rather than assigned neutral or fabricated scores.
 * The API's detailed currencyConviction array retains all eight currencies and their blockers.
 */
export function getCurrencyStrengthIndex(snapshot: MacroSnapshot): CurrencyStrength[] {
  return getEightCurrencyConviction(snapshot)
    .flatMap((item) => item.normalizedScore === null
      ? []
      : [{ currency: item.currency, score: item.normalizedScore }])
    .sort((left, right) => right.score - left.score || left.currency.localeCompare(right.currency));
}

function hourInZone(date: Date, timeZone: string): number {
  const part = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).find((item) => item.type === 'hour')?.value;
  return part ? Number(part) : NaN;
}

/** Liquidity labels are descriptive; execution eligibility is evaluated in UTC by convictionEngine. */
export function getLiquiditySession(date = new Date()): 'ASIAN_RANGE' | 'LONDON_KILLZONE' | 'NY_OVERLAP' | 'OFF_HOURS' {
  const watHour = hourInZone(date, 'Africa/Lagos');
  const newYorkHour = hourInZone(date, 'America/New_York');
  const tokyoHour = hourInZone(date, 'Asia/Tokyo');
  if (watHour >= 8 && watHour < 12) return 'LONDON_KILLZONE';
  if (newYorkHour >= 8 && newYorkHour < 12) return 'NY_OVERLAP';
  if (tokyoHour >= 9 && tokyoHour < 15) return 'ASIAN_RANGE';
  return 'OFF_HOURS';
}

export function getKillzoneActive(date = new Date()): 'LONDON_OPEN' | 'NY_OVERLAP' | 'ASIAN_RANGE' | 'OFF_SESSION' {
  const session = getLiquiditySession(date);
  if (session === 'LONDON_KILLZONE') return 'LONDON_OPEN';
  if (session === 'OFF_HOURS') return 'OFF_SESSION';
  return session;
}
