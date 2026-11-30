import type { MacroSnapshot } from '@/types/macro';
import { getEightCurrencyRelativeValue, getQuantLiquidityWindow } from '@/lib/macro/macroConviction';

export const MAJOR_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'] as const;
export type MajorCurrency = (typeof MAJOR_CURRENCIES)[number];
export type CurrencyStrength = { currency: MajorCurrency; score: number };

/**
 * UI projection of the evidence-gated G8 relative-value engine.
 * Incomplete profiles are withheld rather than assigned neutral or fabricated scores.
 */
export function getCurrencyStrengthIndex(snapshot: MacroSnapshot): CurrencyStrength[] {
  return getEightCurrencyRelativeValue(snapshot)
    .flatMap((item) => item.normalizedScore === null
      ? []
      : [{ currency: item.currency as MajorCurrency, score: item.normalizedScore }])
    .sort((left, right) => right.score - left.score || left.currency.localeCompare(right.currency));
}

function hourInZone(date: Date, timeZone: string): number {
  const part = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).find((item) => item.type === 'hour')?.value;
  return part ? Number(part) : NaN;
}

/** Descriptive local-session label; the governance engine uses UTC liquidity windows. */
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

export function getGovernanceLiquidityWindow(date = new Date()): 'LONDON' | 'NEW_YORK' | 'OFF_SESSION' {
  return getQuantLiquidityWindow(date);
}
