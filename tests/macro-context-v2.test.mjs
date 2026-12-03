import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMacroContextV2 } from '../lib/macroContextV2.ts';

const v1Context = {
  schema_version: '1.0.0',
  generated_at_utc: '2026-12-01T12:00:00.000Z',
  timezone: 'Africa/Lagos',
  symbol: 'EURUSD',
  base: 'EUR',
  quote: 'USD',
  fundamental_bias: 'BULLISH',
  decision_status: 'RESEARCH_CONTEXT_AVAILABLE',
  bias_score: 38,
  confidence: 'MODERATE',
  confidence_basis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY',
  directionalVerdict: 'BULLISH',
  macro_regime: 'DISINFLATION',
  macroRiskRegime: 'RISK_ON',
  macroConvictionScore: 72,
  macroConvictionBlockers: [],
  regimeAlignment: 'ALIGNED',
  volatilityRegime: 'NORMAL',
  vixRiskMultiplier: 1,
  liquidityWindow: 'LONDON',
  liquidityWindowActive: true,
  activeSession: 'LONDON',
  newsLockoutActive: false,
  calendar_verified: true,
  event_risk_status: 'PROVIDER_CALENDAR',
  news_lockout: false,
  next_catalyst: null,
  currencyStrength: [],
  symbols: {},
  research_objectives: {
    targetWinRateMin: 0.6,
    targetWinRateMax: 0.65,
    plannedRewardRisk: 2,
    priority: 'BALANCED_GROWTH',
    drawdownPriority: 'CONTROLLED_DRAWDOWN',
    setupPolicy: 'HIGH_QUALITY_ONLY',
    dailyTradeQuota: null,
    minimumOutOfSampleTrades: 300,
    minimumWalkForwardFolds: 3,
    minimumCotObservations: 52,
  },
  strategy_validation: { status: 'NOT_VALIDATED', verified: false, approved_report_id: null, blockers: ['NOT_VALIDATED'] },
  point_in_time_integrity: {
    status: 'NOT_VERIFIED',
    observations: 0,
    withReleaseTimestamp: 0,
    withVintageTimestamp: 0,
    releaseTimestampCoveragePct: null,
    vintageTimestampCoveragePct: null,
    sourceCount: 0,
    latestRetrievedAtUtc: null,
    historicalValidationEligible: false,
    blockers: ['MISSING_VINTAGE_TIMESTAMPS'],
  },
  policy_diff_bps: null,
  real_policy_rate_diff_bps: null,
  real_yield_diff_bps: null,
  two_year_yield_diff_bps: null,
  cot_percentile_diff: null,
  cross_asset_confirmation: 'INSUFFICIENT_EVIDENCE',
  invalidation_triggers: [],
  provenance: { as_of_utc: '2026-12-01T12:00:00.000Z', source_mode: 'partial', calendar_source: 'provider', cot_source: 'unavailable' },
  disclaimer: 'Read-only research.',
  allowedToTrade: false,
  deskStatus: 'LOCKOUT',
  killSwitchActive: true,
  killSwitchReason: 'MT5 governance unavailable',
  maxRiskPct: 0,
  activeSessionWat: 'LONDON',
  deskLockoutReason: 'MT5 account governance is not connected',
  allowedDirection: 'NONE',
  sovereignShield: {
    status: 'DATA_UNAVAILABLE',
    maxAllowedRiskPct: 0,
    blockReasons: ['ACCOUNT_GOVERNANCE_UNVERIFIED'],
    crowdedUnwindRisk: [],
    governanceVerified: false,
  },
  daily_governance: {
    state: 'NOT_CONNECTED_TO_SERVER',
    trades_taken: null,
    losses: null,
    rolling_7d_drawdown_pct: null,
    drawdown_sample_count: 0,
    daily_stats_time_basis: null,
    heartbeat_received_at_utc: null,
    governance_verified: false,
    locked: true,
    authority: 'MT5_ACCOUNT_SIDE_ENFORCEMENT_REQUIRED',
  },
};

test('v2 research direction survives execution lockout without changing the execution decision', () => {
  const disconnected = buildMacroContextV2(v1Context);
  const connected = buildMacroContextV2({
    ...v1Context,
    allowedToTrade: true,
    deskStatus: 'CLEARED',
    killSwitchActive: false,
    killSwitchReason: null,
    maxRiskPct: 0.5,
    deskLockoutReason: null,
    allowedDirection: 'BUY',
  });

  assert.equal(disconnected.schema_version, '2.0.0');
  assert.equal(disconnected.generated_at_utc, v1Context.generated_at_utc);
  assert.match(disconnected.generated_at_utc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(disconnected.research_context.research_direction, 'BUY');
  assert.equal(disconnected.research_context.direction_semantics, 'FUNDAMENTAL_BIAS_NOT_TRADE_SIGNAL');
  assert.deepEqual(disconnected.research_context, connected.research_context);
  assert.equal('allowedToTrade' in disconnected, false);
  assert.equal('daily_governance' in disconnected, false);
  assert.equal(disconnected.execution_clearance.authorized, false);
  assert.equal(disconnected.execution_clearance.direction, 'NONE');
  assert.equal(connected.execution_clearance.authorized, true);
  assert.equal(connected.execution_clearance.direction, 'BUY');
  assert.equal('daily_governance' in disconnected.research_context, false);
});

test('v2 fails closed on directional output when fundamental evidence is insufficient', () => {
  const payload = buildMacroContextV2({
    ...v1Context,
    decision_status: 'INSUFFICIENT_EVIDENCE',
    fundamental_bias: 'BULLISH',
    bias_score: null,
  });

  assert.equal(payload.research_context.research_status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(payload.research_context.research_direction, 'NONE');
});
