export type MarketShiftState =
  | 'NORMAL'
  | 'ELEVATED_VOL'
  | 'REGIME_SHIFT'
  | 'EVENT_LOCKOUT'
  | 'KILL_SWITCH';

export type MarketShiftVerdict = 'APPROVE' | 'REDUCE' | 'REJECT' | 'ABSTAIN';

export type MarketShiftTelemetry = {
  evaluatedAtUtc: string;
  calendarVerified: boolean;
  calendarAgeSeconds: number | null;
  eventLockout: boolean;
  rolloverLockout: boolean;
  heartbeatAgeSeconds: number | null;
  globalKillSwitch: boolean;
  atrRatio: number | null;
  realizedRangeRatio: number | null;
  volatilityZ: number | null;
  spreadRatio: number | null;
  spreadRobustZ: number | null;
  tickGapSeconds: number | null;
  expectedTickGapSeconds: number | null;
  usdImpulseZ: number | null;
  crossPairDislocationBps: number | null;
  crossPairDislocationZ: number | null;
  trendSlopeInflection: boolean | null;
  dailyLossPct: number | null;
  hwmDrawdownPct: number | null;
  marginUsagePct: number | null;
  fiveMinuteDrawdownVelocityPct: number | null;
};

export type MarketShiftDecision = {
  state: MarketShiftState;
  verdict: MarketShiftVerdict;
  riskCeilingPct: 0 | 0.125 | 0.25;
  reasons: string[];
  evaluatedAtUtc: string;
};

const finite = (value: number | null): value is number =>
  value !== null && Number.isFinite(value);

const isoUtc = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  && Number.isFinite(Date.parse(value));

export function evaluateMarketShift(input: MarketShiftTelemetry): MarketShiftDecision {
  const reasons: string[] = [];
  const decision = (
    state: MarketShiftState,
    verdict: MarketShiftVerdict,
    riskCeilingPct: 0 | 0.125 | 0.25,
  ): MarketShiftDecision => ({
    state,
    verdict,
    riskCeilingPct,
    reasons,
    evaluatedAtUtc: input.evaluatedAtUtc,
  });

  if (!isoUtc(input.evaluatedAtUtc)) {
    reasons.push('INVALID_EVALUATION_TIMESTAMP');
    return decision('EVENT_LOCKOUT', 'ABSTAIN', 0);
  }

  if (input.globalKillSwitch) {
    reasons.push('GLOBAL_KILL_SWITCH_ACTIVE');
    return decision('KILL_SWITCH', 'REJECT', 0);
  }

  if (
    finite(input.dailyLossPct) && input.dailyLossPct >= 1
    || finite(input.hwmDrawdownPct) && input.hwmDrawdownPct >= 4
  ) {
    reasons.push('HARD_CAPITAL_PRESERVATION_LIMIT');
    return decision('KILL_SWITCH', 'REJECT', 0);
  }

  const required: Array<[string, number | null]> = [
    ['CALENDAR_AGE', input.calendarAgeSeconds],
    ['HEARTBEAT_AGE', input.heartbeatAgeSeconds],
    ['ATR_RATIO', input.atrRatio],
    ['REALIZED_RANGE_RATIO', input.realizedRangeRatio],
    ['VOLATILITY_Z', input.volatilityZ],
    ['SPREAD_RATIO', input.spreadRatio],
    ['SPREAD_ROBUST_Z', input.spreadRobustZ],
    ['TICK_GAP', input.tickGapSeconds],
    ['EXPECTED_TICK_GAP', input.expectedTickGapSeconds],
    ['USD_IMPULSE_Z', input.usdImpulseZ],
    ['CROSS_PAIR_DISLOCATION_BPS', input.crossPairDislocationBps],
    ['CROSS_PAIR_DISLOCATION_Z', input.crossPairDislocationZ],
    ['DAILY_LOSS', input.dailyLossPct],
    ['HWM_DRAWDOWN', input.hwmDrawdownPct],
    ['MARGIN_USAGE', input.marginUsagePct],
    ['DRAWDOWN_VELOCITY', input.fiveMinuteDrawdownVelocityPct],
  ];

  const missing = required.filter(([, value]) => !finite(value)).map(([name]) => name);
  if (!input.calendarVerified || missing.length > 0 || input.trendSlopeInflection === null) {
    reasons.push(!input.calendarVerified ? 'CALENDAR_UNVERIFIED' : 'REQUIRED_TELEMETRY_MISSING');
    if (missing.length) reasons.push(...missing.map((name) => 'MISSING_' + name));
    if (input.trendSlopeInflection === null) reasons.push('MISSING_TREND_SLOPE_STATE');
    return decision('EVENT_LOCKOUT', 'ABSTAIN', 0);
  }

  if (input.calendarAgeSeconds! < 0 || input.calendarAgeSeconds! > 900) {
    reasons.push('CALENDAR_STALE_OR_CLOCK_INVALID');
    return decision('EVENT_LOCKOUT', 'ABSTAIN', 0);
  }

  if (input.heartbeatAgeSeconds! < 0 || input.heartbeatAgeSeconds! > 90) {
    reasons.push('MT5_HEARTBEAT_STALE_OR_CLOCK_INVALID');
    return decision('EVENT_LOCKOUT', 'ABSTAIN', 0);
  }

  if (input.eventLockout || input.rolloverLockout) {
    reasons.push(input.eventLockout ? 'HIGH_IMPACT_EVENT_BLACKOUT' : 'ROLLOVER_BLACKOUT');
    return decision('EVENT_LOCKOUT', 'REJECT', 0);
  }

  if (input.dailyLossPct! >= 0.75) {
    reasons.push('DAILY_LOSS_PRE_LOCK_THRESHOLD');
    return decision('REGIME_SHIFT', 'REJECT', 0);
  }

  if (input.hwmDrawdownPct! >= 3) {
    reasons.push('HWM_PRE_LOCK_THRESHOLD');
    return decision('REGIME_SHIFT', 'REJECT', 0);
  }

  if (input.marginUsagePct! >= 25) {
    reasons.push('MARGIN_USAGE_HARD_CEILING');
    return decision('REGIME_SHIFT', 'REJECT', 0);
  }

  if (input.heartbeatAgeSeconds! > 30) {
    reasons.push('MT5_HEARTBEAT_DEGRADED');
    return decision('REGIME_SHIFT', 'ABSTAIN', 0);
  }

  const hardVolatilityShock =
    input.atrRatio! >= 2.5 && input.volatilityZ! >= 3
    || input.realizedRangeRatio! >= 3 && input.volatilityZ! >= 3;

  const hardSpreadShock =
    input.spreadRatio! >= 3
    || input.spreadRobustZ! >= 8;

  const hardTickFailure =
    input.tickGapSeconds! >= 10
    || input.expectedTickGapSeconds! > 0
      && input.tickGapSeconds! >= 10 * input.expectedTickGapSeconds!;

  const hardCrossPairDislocation =
    Math.abs(input.crossPairDislocationBps!) >= 10
    && Math.abs(input.crossPairDislocationZ!) >= 3;

  if (hardVolatilityShock || hardSpreadShock || hardTickFailure || hardCrossPairDislocation) {
    if (hardVolatilityShock) reasons.push('HARD_VOLATILITY_SHOCK');
    if (hardSpreadShock) reasons.push('HARD_SPREAD_SHOCK');
    if (hardTickFailure) reasons.push('HARD_TICK_LIQUIDITY_FAILURE');
    if (hardCrossPairDislocation) reasons.push('HARD_CROSS_PAIR_DISLOCATION');
    return decision('REGIME_SHIFT', 'ABSTAIN', 0);
  }

  let score = 0;
  if (input.atrRatio! >= 1.8) { score++; reasons.push('ATR_EXPANSION'); }
  if (input.realizedRangeRatio! >= 2) { score++; reasons.push('REALIZED_RANGE_EXPANSION'); }
  if (input.spreadRatio! >= 2 || input.spreadRobustZ! >= 6) { score++; reasons.push('SPREAD_DETERIORATION'); }
  if (input.expectedTickGapSeconds! > 0 && input.tickGapSeconds! >= 5 * input.expectedTickGapSeconds!) {
    score++;
    reasons.push('TICK_ARRIVAL_ANOMALY');
  }
  if (Math.abs(input.usdImpulseZ!) >= 3) { score++; reasons.push('USD_IMPULSE_SHOCK'); }
  if (Math.abs(input.crossPairDislocationZ!) >= 3) { score += 2; reasons.push('CROSS_PAIR_DISLOCATION'); }
  if (input.trendSlopeInflection) { score++; reasons.push('TREND_SLOPE_INFLECTION'); }
  if (
    input.dailyLossPct! >= 0.5
    || input.hwmDrawdownPct! >= 2.5
    || input.marginUsagePct! >= 20
    || input.fiveMinuteDrawdownVelocityPct! >= 0.2
  ) {
    score++;
    reasons.push('CAPITAL_STRESS_WARNING');
  }

  if (score >= 3) return decision('REGIME_SHIFT', 'ABSTAIN', 0);
  if (score >= 1) return decision('ELEVATED_VOL', 'REDUCE', 0.125);
  return decision('NORMAL', 'APPROVE', 0.25);
}
