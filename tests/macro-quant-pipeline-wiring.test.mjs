import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getFreshCotPosition } from '../lib/macro/cotStatistics.ts';
import { getBankOfCanadaHealth } from '../lib/macro/bankOfCanadaHealth.ts';
import { calculateGoldDriverScore } from '../lib/macro/goldScoring.ts';
import { classifyDirectionalEvidence, resolveDossierRegime } from '../lib/macro/dossierEvidence.ts';
import { getEightCurrencyRelativeValue } from '../lib/macro/macroConviction.ts';

const now = Date.parse('2026-12-04T12:00:00.000Z');

test('all seven CFTC markets share the 12-calendar-day verified freshness rule', () => {
  const markets = ['GOLD', 'AUD', 'EUR', 'JPY', 'GBP', 'CHF', 'CAD'];
  const snapshot = {
    cotSource: 'provider',
    cot: markets.map((market) => ({
      market,
      netContracts: 100,
      percentile: 52,
      sampleSize: 52,
      reportDate: '2026-11-24',
    })),
  };
  assert.ok(getFreshCotPosition(snapshot, 'GOLD', now));
  assert.equal(getFreshCotPosition(snapshot, 'GOLD', Date.parse('2026-12-06T12:00:00.000Z'))?.reportDate, '2026-11-24');
  assert.equal(getFreshCotPosition(snapshot, 'GOLD', Date.parse('2026-12-07T12:00:00.000Z')), undefined);

  const freshMarkets = markets.filter((market) => getFreshCotPosition(snapshot, market, now));
  assert.equal(freshMarkets.length, 7);
  assert.match(readFileSync(new URL('../lib/macro/providerTelemetry.ts', import.meta.url), 'utf8'),
    /getFreshCotPosition\(snapshot, market, nowTimestamp\)/);
});

test('gold produces a deterministic core score without optional COT or curve inputs', () => {
  const result = calculateGoldDriverScore({
    realYield: 2.95,
    breakevenLevel: 2.13,
    breakevenChange: null,
    creditOasZ: 0.94,
    vix: 18.46,
    curveSpread: null,
    cotPercentile: null,
  });
  assert.equal(result.evidenceCoveragePct, 80);
  assert.equal(result.directionalVerdict, 'BEARISH');
  assert.ok(Number.isFinite(result.score));
  assert.ok(result.supportingEvidence.length > 0);
  assert.ok(result.contradictingEvidence.length > 0);
});

test('USD Treasury yields and ECB EUR yields score independently of unavailable G8 yield feeds', () => {
  const currencies = [
    {
      code: 'USD', policyRate: 3.35, policyRateSource: 'provider', policyRateObservationDate: '2026-12-03',
      inflation: 2.76, inflationSource: 'provider', inflationProvider: 'BLS', inflationObservationDate: '2026-11-01',
    },
    {
      code: 'EUR', policyRate: 2, policyRateSource: 'provider', policyRateObservationDate: '2026-12-03',
      inflation: 3.2, inflationSource: 'provider', inflationProvider: 'ECB', inflationObservationDate: '2026-11-01',
      twoYearYield: 3.044, twoYearYieldSource: 'provider', twoYearYieldObservationDate: '2026-12-03',
      twoYearYieldProvider: 'ECB',
    },
  ];
  const snapshot = {
    source: 'provider',
    cotSource: 'unavailable',
    currencies,
    cot: [],
    catalysts: [],
    usTreasury: {
      source: 'US TREASURY',
      observationDate: '2026-12-03',
      nominal2YPct: 4.86,
      nominal10YPct: 5.08,
    },
  };
  const scores = getEightCurrencyRelativeValue(snapshot, now);
  const usd = scores.find((item) => item.currency === 'USD');
  const eur = scores.find((item) => item.currency === 'EUR');
  assert.equal(usd.status, 'AVAILABLE');
  assert.equal(usd.evidenceCoveragePct, 90);
  assert.equal(usd.blockers.includes('FRESH_PROVIDER_2Y_SOVEREIGN_YIELD_MISSING'), false);
  assert.equal(usd.blockers.includes('FRESH_PROVIDER_10Y_SOVEREIGN_YIELD_MISSING'), false);
  assert.equal(eur.status, 'AVAILABLE');
  assert.equal(eur.evidenceCoveragePct, 70);
  assert.ok(eur.blockers.includes('FRESH_PROVIDER_10Y_SOVEREIGN_YIELD_MISSING'));
});

test('verified EURUSD bearish drivers support the bearish score and resolve pair regime', () => {
  const evidence = classifyDirectionalEvidence(-55, [
    { difference: -135, positiveText: 'policy premium', negativeText: 'policy discount' },
    { difference: -179, positiveText: 'real yield favors base', negativeText: 'real yield favors quote' },
    { difference: -182, positiveText: '2Y favors base', negativeText: '2Y favors quote' },
  ]);
  assert.deepEqual(evidence.supporting, ['policy discount', 'real yield favors quote', '2Y favors quote']);
  assert.deepEqual(evidence.contradicting, []);
  assert.equal(resolveDossierRegime('INSUFFICIENT_EVIDENCE', true, -135, -179, -182), 'POLICY_DIVERGENCE_CARRY');
  assert.equal(resolveDossierRegime('INSUFFICIENT_EVIDENCE', true, -135, 179, -182), 'INSUFFICIENT_EVIDENCE');
  const dossierSource = readFileSync(new URL('../lib/macro/dossierEngine.ts', import.meta.url), 'utf8');
  assert.match(dossierSource, /classifyDirectionalEvidence\(biasScore/);
  assert.match(dossierSource, /resolveDossierRegime\(/);
});

test('Bank of Canada policy and CPI health is separate from stale optional daily yields', () => {
  const snapshot = {
    source: 'provider',
    cotSource: 'unavailable',
    currencies: [{
      code: 'CAD',
      policyRate: 2.25,
      policyRateSource: 'provider',
      policyRateProvider: 'Bank of Canada',
      policyRateObservationDate: '2026-12-02',
      inflation: 2.5,
      inflationSource: 'provider',
      inflationProvider: 'Bank of Canada',
      inflationObservationDate: '2026-11-01',
      twoYearYield: 3.2,
      twoYearYieldSource: 'provider',
      twoYearYieldProvider: 'Bank of Canada',
      twoYearYieldObservationDate: '2026-12-02',
      tenYearYield: 3.8,
      tenYearYieldSource: 'provider',
      tenYearYieldProvider: 'Bank of Canada',
      tenYearYieldObservationDate: '2026-10-01',
    }],
    cot: [],
    catalysts: [],
  };
  const health = getBankOfCanadaHealth(snapshot.currencies[0], now);
  assert.equal(health.core.status, 'HEALTHY');
  assert.equal(health.core.latestObservationDate, '2026-12-02');
  assert.equal(health.yields.status, 'DEGRADED');
  assert.equal(health.yields.freshness, 'STALE');
  const providerSource = readFileSync(new URL('../lib/macro/providerTelemetry.ts', import.meta.url), 'utf8');
  assert.match(providerSource, /getBankOfCanadaHealth\(cad, nowTimestamp\)/);
  assert.match(providerSource, /Bank of Canada benchmark yields/);
});
