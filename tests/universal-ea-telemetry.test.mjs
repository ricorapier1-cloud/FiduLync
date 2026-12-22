import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseUniversalEaTelemetry } from '../lib/universalEaTelemetry.ts';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const valid = () => ({
  contract_version: '1.0.0',
  request_id: 'req-20261222-001',
  client_timestamp_utc: new Date().toISOString(),
  ea: { ea_id: 'vendor.strategy', ea_version: '2.4.1', instance_id: 'node-01', platform: 'cTrader' },
  broker: { name: 'Example Broker', server: 'Live-01' },
  account: { reference: 'account-123456', currency: 'USD', balance: 1000, equity: 998, margin: 50, free_margin: 948 },
  portfolio: { open_positions: 2, floating_pnl: -2 },
  symbols: ['EURUSD.a', 'XAUUSDm'],
  metrics: { volatility_z: 1.2, spread_state: 'NORMAL', hedging_enabled: true },
});

test('universal telemetry accepts multiple platforms and preserves broker-specific symbols', () => {
  for (const platform of ['MT5', 'MT4', 'cTrader', 'FIX', 'CUSTOM']) {
    const payload = valid();
    payload.ea.platform = platform;
    const parsed = parseUniversalEaTelemetry(payload);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.value.ea.platform, platform);
      assert.deepEqual(parsed.value.symbols, ['EURUSD.a', 'XAUUSDm']);
    }
  }
});

test('universal telemetry rejects malformed identity, account and metrics', () => {
  const base = valid();
  assert.equal(parseUniversalEaTelemetry({ ...base, ea: { ...base.ea, instance_id: '' } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, account: { ...base.account, currency: 'US' } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, metrics: { 'bad key': 1 } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, metrics: { huge: Number.POSITIVE_INFINITY } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, metrics: { api_token: 'secret-value' } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, account: { ...base.account, reference: ' account-123456 ' } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, symbols: ['EURUSD#'] }).ok, true);
  assert.equal(parseUniversalEaTelemetry({ ...base, symbols: ['EUR/USD'] }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, symbols: ['EURUSD', 'EURUSD'] }).ok, false);
});

test('universal telemetry enforces bounded and typed account and portfolio values', () => {
  const base = valid();
  assert.equal(parseUniversalEaTelemetry({ ...base, account: { ...base.account, balance: -1 } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, portfolio: { ...base.portfolio, open_positions: 1.5 } }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, symbols: Array.from({ length: 65 }, (_, i) => 'FX' + i) }).ok, false);
  assert.equal(parseUniversalEaTelemetry({ ...base, metrics: Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['metric' + i, i])) }).ok, false);
});

test('universal telemetry endpoint authenticates, rate limits, bounds, hashes account references and supports scoped reads', () => {
  const route = read('app/api/v4/ea-telemetry/route.ts');
  assert.match(route, /authenticateMacroApiClient/);
  assert.match(route, /consumeRequestRateLimit/);
  assert.match(route, /readBoundedJson\(request, 16_384\)/);
  assert.match(route, /createHmac\('sha256'/);
  assert.match(route, /MACROLYNC_ACCOUNT_REFERENCE_HASH_KEY/);
  assert.match(route, /macrolinc_ingest_universal_ea_telemetry/);
  assert.match(route, /EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED/);
  assert.match(route, /export async function GET/);
  assert.match(route, /macrolinc_get_universal_ea_telemetry/);
  assert.match(route, /identity\.clientId/);
  assert.match(route, /freshness: ageSeconds !== null && ageSeconds <= 60 \? 'FRESH' : 'STALE'/);
  assert.doesNotMatch(route, /OrderSend|OrderModify|OrderClose|risk_ceiling|pause_entries/);
});

test('universal telemetry migration uses isolated identities, append-only snapshots and server-only writes', () => {
  const sql = read('supabase/migrations/20261222120000_macrolinc_universal_ea_telemetry.sql');
  assert.match(sql, /unique \(client_id, platform, ea_id, instance_id\)/);
  assert.match(sql, /unique \(instance_id, request_id\)/);
  assert.match(sql, /account_reference_hash text not null/);
  assert.match(sql, /account_currency text not null/);
  const readFunctionStart = sql.indexOf('create or replace function public.macrolinc_get_universal_ea_telemetry');
  const readFunctionEnd = sql.indexOf('$function$;', readFunctionStart);
  assert.doesNotMatch(sql.slice(readFunctionStart, readFunctionEnd), /account_reference_hash/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.macrolinc_universal_ea_telemetry from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.macrolinc_ingest_universal_ea_telemetry/);
  assert.match(sql, /macrolinc_get_universal_ea_telemetry/);
  assert.match(sql, /snapshot\.instance_id = i\.id/);
  assert.match(sql, /greatest\(public\.macrolinc_universal_ea_instances\.last_seen_at, excluded\.last_seen_at\)/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.equal((sql.match(/security invoker/g) ?? []).length, 2);
  assert.doesNotMatch(sql, /security definer/i);
  assert.match(sql, /magic numbers are optional metadata only/);
});

test('universal telemetry contract is documented as observational and credential-free', () => {
  const docs = read('docs/MACROLYNC_UNIVERSAL_EA_CONTRACT_V1.md');
  assert.match(docs, /POST \/api\/v4\/ea-telemetry/);
  assert.match(docs, /Account references are HMAC-hashed before storage/);
  assert.match(docs, /Passwords, investor passwords, API keys and broker credentials are not accepted or needed/);
  assert.match(docs, /EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED/);
});
