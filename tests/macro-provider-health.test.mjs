import test from 'node:test';
import assert from 'node:assert/strict';
import { getBlsLaborCoverage } from '../lib/macro/providerHealth.ts';

test('BLS labor feed health does not depend on which provider supplies the active inflation series', () => {
  const currency = {
    unemploymentProvider: 'BLS',
    unemploymentObservationDate: '2026-10',
    wageGrowthProvider: 'BLS',
    wageGrowthObservationDate: '2026-10',
  };
  assert.deepEqual(getBlsLaborCoverage(currency, Date.parse('2026-12-02T12:00:00Z')), { available: true, fresh: true });
});

test('BLS labor feed health fails closed when either labor observation is stale or missing', () => {
  assert.deepEqual(getBlsLaborCoverage({
    unemploymentProvider: 'BLS',
    unemploymentObservationDate: '2026-10',
    wageGrowthProvider: 'BLS',
    wageGrowthObservationDate: undefined,
  }, Date.parse('2026-12-02T12:00:00Z')), { available: true, fresh: false });
});
