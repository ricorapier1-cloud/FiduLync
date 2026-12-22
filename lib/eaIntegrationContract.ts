/**
 * MacroLync Universal EA Integration Contract — V1.
 *
 * Transport-neutral types and validation shared by future adapters. This module
 * is deliberately observational: it contains no trade permission or execution API.
 */
export const MACROLYNC_EA_CONTRACT_VERSION = '1.0.0' as const;

export type MacroLyncFreshness =
  | 'LIVE' | 'DELAYED' | 'LATEST_PUBLISHED' | 'CACHED'
  | 'STALE' | 'DERIVED' | 'UNAVAILABLE';

export interface MacroLyncEaIdentity {
  ea_id: string;
  ea_version: string;
  instance_id: string;
  platform: string;
  strategy_label?: string;
  vendor?: string;
  magic_number?: number;
}

export interface MacroLyncResearchRequest {
  contract_version: typeof MACROLYNC_EA_CONTRACT_VERSION;
  request_id: string;
  client_timestamp_utc: string;
  symbol: string;
  research_symbol?: string;
  platform: string;
  ea: MacroLyncEaIdentity;
  requested_features?: string[];
}

export interface MacroLyncResearchFeature {
  value: unknown;
  unit?: string;
  freshness: MacroLyncFreshness;
  observed_at_utc?: string;
  published_at_utc?: string;
  retrieved_at_utc?: string;
  source?: string;
  methodology?: string;
  confidence?: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT_EVIDENCE';
}

export interface MacroLyncResearchResponse {
  contract_version: typeof MACROLYNC_EA_CONTRACT_VERSION;
  request_id: string;
  generated_at_utc: string;
  symbol: string;
  status: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';
  research_symbol: string | null;
  research_context: Record<string, unknown> | null;
  data_integrity: { status: 'VERIFIED' | 'UNVERIFIED' | 'UNAVAILABLE'; point_in_time_status: string | null; calendar_verified: boolean | null };
  authenticated_client_id: string;
  limitations: string[];
}

/** Validate identity without assuming a broker, symbol convention or strategy. */
export function isValidEaIdentity(value: unknown): value is MacroLyncEaIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  const required = ['ea_id', 'ea_version', 'instance_id', 'platform'];
  if (required.some((key) => typeof item[key] !== 'string'
    || !(item[key] as string).trim()
    || (item[key] as string).length > 128
    || (item[key] as string).trim() !== (item[key] as string))) return false;
  if (item.strategy_label !== undefined && (typeof item.strategy_label !== 'string' || item.strategy_label.length > 128)) return false;
  if (item.vendor !== undefined && (typeof item.vendor !== 'string' || item.vendor.length > 128)) return false;
  if (item.magic_number !== undefined && (typeof item.magic_number !== 'number' || !Number.isSafeInteger(item.magic_number) || item.magic_number < 0)) return false;
  return true;
}

/** Accept broker suffixes and non-FX instruments as identifiers; never silently rewrite them. */
export function isValidResearchSymbol(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1 && value.length <= 32
    && /^[A-Za-z0-9._#-]+$/.test(value);
}
