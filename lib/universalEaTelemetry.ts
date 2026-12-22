import { isValidEaIdentity, isValidResearchSymbol, type MacroLyncEaIdentity } from './eaIntegrationContract.ts';

export interface UniversalEaTelemetryPayload {
  contract_version: '1.0.0';
  request_id: string;
  client_timestamp_utc: string;
  ea: MacroLyncEaIdentity;
  broker: { name?: string; server?: string };
  account: { reference: string; currency: string; balance: number; equity: number; margin: number; free_margin: number };
  portfolio: { open_positions: number; floating_pnl: number };
  symbols: string[];
  metrics: Record<string, number | string | boolean | null>;
}

export type UniversalEaTelemetryParseResult =
  | { ok: true; value: UniversalEaTelemetryPayload }
  | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const boundedNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const optionalText = (value: unknown, max: number): value is string | undefined =>
  value === undefined || (typeof value === 'string' && value.trim().length > 0 && value.length <= max);

/** Validate a transport-neutral telemetry envelope without assuming MT5 or a strategy. */
export function parseUniversalEaTelemetry(value: unknown): UniversalEaTelemetryParseResult {
  if (!isRecord(value) || value.contract_version !== '1.0.0'
    || typeof value.request_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.request_id)
    || typeof value.client_timestamp_utc !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value.client_timestamp_utc)
    || !Number.isFinite(Date.parse(value.client_timestamp_utc))
    || !isValidEaIdentity(value.ea)
    || !isRecord(value.broker) || !optionalText(value.broker.name, 128) || !optionalText(value.broker.server, 128)
    || !isRecord(value.account)
    || typeof value.account.reference !== 'string' || value.account.reference.trim().length < 1 || value.account.reference !== value.account.reference.trim() || value.account.reference.length > 256
    || typeof value.account.currency !== 'string' || !/^[A-Z]{3}$/.test(value.account.currency)
    || !boundedNumber(value.account.balance, 0, 1e15)
    || !boundedNumber(value.account.equity, 0, 1e15)
    || !boundedNumber(value.account.margin, 0, 1e15)
    || !boundedNumber(value.account.free_margin, 0, 1e15)
    || !isRecord(value.portfolio)
    || !boundedNumber(value.portfolio.open_positions, 0, 100000) || !Number.isInteger(value.portfolio.open_positions)
    || !boundedNumber(value.portfolio.floating_pnl, -1e15, 1e15)
    || !Array.isArray(value.symbols) || value.symbols.length > 64
    || !value.symbols.every(isValidResearchSymbol)
    || new Set(value.symbols).size !== value.symbols.length
    || !isRecord(value.metrics) || Object.keys(value.metrics).length > 64
    || !Object.entries(value.metrics).every(([key, metric]) =>
      /^[a-z][a-z0-9_.-]{0,63}$/.test(key)
      && !/(?:password|secret|token|credential|api.?key|access.?key|private.?key)/i.test(key)
      && (metric === null || typeof metric === 'boolean'
        || (typeof metric === 'string' && metric.length <= 128)
        || (typeof metric === 'number' && Number.isFinite(metric) && Math.abs(metric) <= 1e15)))) {
    return { ok: false, error: 'Telemetry payload does not match MacroLync Universal EA Telemetry Contract 1.0.0.' };
  }

  if (value.ea.platform.length > 64) {
    return { ok: false, error: 'EA platform identifier is too long.' };
  }

  return {
    ok: true,
    value: {
      contract_version: '1.0.0',
      request_id: value.request_id,
      client_timestamp_utc: value.client_timestamp_utc,
      ea: value.ea,
      broker: {
        ...(value.broker.name === undefined ? {} : { name: value.broker.name }),
        ...(value.broker.server === undefined ? {} : { server: value.broker.server }),
      },
      account: value.account as UniversalEaTelemetryPayload['account'],
      portfolio: value.portfolio as UniversalEaTelemetryPayload['portfolio'],
      symbols: [...value.symbols],
      metrics: value.metrics as UniversalEaTelemetryPayload['metrics'],
    },
  };
}
