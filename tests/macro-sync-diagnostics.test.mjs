import test from 'node:test';
import assert from 'node:assert/strict';
import { getMissingCadenceColumn, getSafeErrorMetadata, isMissingCadenceColumnError } from '../lib/macro/syncDiagnostics.ts';

test('sync diagnostics redact credentials, URLs, and sensitive assignments', () => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cron-secret-value';
  try {
    const metadata = getSafeErrorMetadata({
      code: 'PGRST204',
      message: 'Bearer test-cron-secret-value failed at https://db.example.test/path?api_key=abc token=xyz',
    });
    assert.equal(metadata.error_code, 'PGRST204');
    assert.doesNotMatch(metadata.error_message, /test-cron-secret-value|db\.example\.test|abc|xyz/);
    assert.match(metadata.error_message, /\[REDACTED\]/);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
});

test('legacy-schema fallback is limited to missing cadence metadata columns', () => {
  assert.equal(isMissingCadenceColumnError({
    code: 'PGRST204',
    message: "Could not find the 'cadence' column of 'macro_observations' in the schema cache",
  }), true);
  assert.equal(getMissingCadenceColumn({
    code: 'PGRST204',
    message: "Could not find the 'observation_date' column of 'macro_observations' in the schema cache",
  }), 'observation_date');
  assert.equal(isMissingCadenceColumnError({
    code: '23505',
    message: 'duplicate key violates unique constraint',
  }), false);
  assert.equal(isMissingCadenceColumnError({
    code: '42703',
    message: 'column source_hash does not exist',
  }), false);
});
