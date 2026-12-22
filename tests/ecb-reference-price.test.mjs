import test from 'node:test';
import assert from 'node:assert/strict';
import { isAdmissibleEcbReferencePrice } from '../lib/macro/ecbReferencePrice.ts';

const snapshotAt = '2026-12-23T06:00:00.000Z';

test('accepts a valid prior-day ECB reference rate retrieved before the snapshot', () => {
  assert.equal(isAdmissibleEcbReferencePrice(
    '2026-12-22', '2026-12-22T15:00:00.000Z', snapshotAt,
  ), true);
});

test('rejects same-day and future reference dates', () => {
  assert.equal(isAdmissibleEcbReferencePrice(
    '2026-12-23', '2026-12-23T05:00:00.000Z', snapshotAt,
  ), false);
  assert.equal(isAdmissibleEcbReferencePrice(
    '2026-12-24', '2026-12-22T15:00:00.000Z', snapshotAt,
  ), false);
});

test('rejects rates retrieved after the snapshot even when their reference date is earlier', () => {
  assert.equal(isAdmissibleEcbReferencePrice(
    '2026-12-22', '2026-12-23T06:00:01.000Z', snapshotAt,
  ), false);
});

test('rejects malformed dates and missing or invalid timestamps', () => {
  assert.equal(isAdmissibleEcbReferencePrice('2026-2-22', '2026-12-22T15:00:00.000Z', snapshotAt), false);
  assert.equal(isAdmissibleEcbReferencePrice('2026-02-30', '2026-12-22T15:00:00.000Z', snapshotAt), false);
  assert.equal(isAdmissibleEcbReferencePrice(null, '2026-12-22T15:00:00.000Z', snapshotAt), false);
  assert.equal(isAdmissibleEcbReferencePrice('2026-12-22', null, snapshotAt), false);
  assert.equal(isAdmissibleEcbReferencePrice('2026-12-22', 'not-a-time', snapshotAt), false);
});
