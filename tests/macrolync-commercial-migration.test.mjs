import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20270102120000_macrolync_commercial_mvp.sql', import.meta.url), 'utf8');

test('commercial migration is additive and keeps legacy execution surfaces untouched', () => {
  assert.match(sql, /alter table public\.profiles\s+add column if not exists/);
  assert.doesNotMatch(sql, /\b(drop table|truncate table|drop column)\b/i);
  assert.doesNotMatch(sql, /public\.(macrolinc_daily_score_ledger|macro_observations|mt5_accounts)\s+(drop|alter|truncate)/i);
  assert.match(sql, /commercial entitlement is deliberately isolated/i);
});

test('browser profile access is column-scoped and excludes sensitive KYC/bank columns', () => {
  assert.match(sql, /grant select \(id, email, country, plan, subscription_status, is_founding, expires_at, created_at\)\s+on public\.profiles to authenticated/i);
  assert.match(sql, /create or replace view public\.macrolync_profiles_safe\s+with \(security_invoker = true\)/i);
  assert.doesNotMatch(sql, /grant select[^;]*(bvn_hash|local_bank_code|local_account_number|kyc_status)/i);
});

test('daily bias entitlement is limited to the new commercial table', () => {
  assert.match(sql, /create policy "macrolync_daily_bias_entitled_read"[\s\S]*?on public\.daily_bias[\s\S]*?expires_at > now\(\)/i);
  assert.match(sql, /private\.is_macrolync_admin\(\)/);
  assert.doesNotMatch(sql, /create policy[^;]*on public\.(macrolinc_daily_score_ledger|macro_observations|ea_accounts)/i);
});

test('founding seats are serialized, reclaimed on expiry, and capped at twenty', () => {
  assert.match(sql, /claimed_count integer not null default 0 check \(claimed_count between 0 and 20\)/i);
  assert.match(sql, /from public\.macrolync_founding_counter[\s\S]*?for update/i);
  assert.match(sql, /Recheck after acquiring the lock/i);
  assert.match(sql, /where status in \('RESERVED','ASSIGNED'\)/i);
  assert.match(sql, /if v_count >= 20 then/i);
  assert.match(sql, /interval '30 minutes'/i);
  assert.match(sql, /grant execute on function private\.reserve_macrolync_founding_slot\(uuid\) to service_role/i);
  assert.match(sql, /assign_macrolync_founding_slot\(p_user_id uuid, p_payment_id uuid\)/i);
  assert.match(sql, /verified_founding_payment_required/i);
});

test('payments are USD-only, idempotent by unique reference, and refunds preserve event history', () => {
  assert.match(sql, /reference text not null unique/i);
  assert.match(sql, /currency text not null default 'USD' check \(currency = 'USD'\)/i);
  assert.match(sql, /'SUCCESS','FAILED','REFUNDED'/i);
  assert.match(sql, /create table if not exists public\.payment_events/i);
  assert.match(sql, /payment_events_are_append_only/i);
  assert.match(sql, /old\.status <> 'SUCCESS' and new\.status = 'REFUNDED'/i);
});

test('publication creates proof row; live-price evidence is mandatory for adjudication', () => {
  assert.match(sql, /create trigger macrolync_daily_bias_create_proof/i);
  assert.match(sql, /price_evidence_status in \('VERIFIED_LIVE','UNAVAILABLE'\)/i);
  assert.match(sql, /cannot_adjudicate_without_verified_live_publication_price/i);
  assert.equal((sql.match(/price_source !~\* '\(ecb\|frankfurter\|reference\)'/g) ?? []).length, 2);
  assert.match(sql, /proof_result_already_locked/i);
  assert.match(sql, /published_daily_bias_is_immutable/i);
});

test('journal fields are user-owned and contain no MT5 password field', () => {
  assert.match(sql, /create table if not exists public\.journal_profile[\s\S]*?mt5_account text,[\s\S]*?broker text,[\s\S]*?balance numeric[\s\S]*?account_currency text/i);
  assert.match(sql, /create policy "macrolync_journal_profile_own"[\s\S]*?for all to authenticated/i);
  assert.doesNotMatch(sql, /mt5_password|broker_password|account_password/i);
});

test('admin claim comes only from app_metadata, never user_metadata', () => {
  assert.match(sql, /auth\.jwt\(\) -> 'app_metadata' ->> 'macrolync_admin'/i);
  assert.doesNotMatch(sql, /auth\.jwt\(\) -> 'user_metadata'[\s\S]{0,100}macrolync_admin/i);
  assert.match(sql, /set search_path = ''/i);
});

test('concurrent reservation model never grants more than twenty founding places', async () => {
  let claimed = 0;
  let lock = Promise.resolve();
  const reserve = async () => {
    let release;
    const previous = lock;
    lock = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      if (claimed >= 20) return false;
      claimed += 1;
      return true;
    } finally {
      release();
    }
  };
  const results = await Promise.all(Array.from({ length: 100 }, () => reserve()));
  assert.equal(results.filter(Boolean).length, 20);
  assert.equal(claimed, 20);
});
