import type { MacroContextPayload, MacroContextV2Payload } from '../types/desk';

function getResearchDirection(
  status: MacroContextPayload['decision_status'],
  fundamentalBias: string,
): MacroContextV2Payload['research_context']['research_direction'] {
  if (status !== 'RESEARCH_CONTEXT_AVAILABLE') return 'NONE';
  if (fundamentalBias.includes('BULLISH')) return 'BUY';
  if (fundamentalBias.includes('BEARISH')) return 'SELL';
  return 'NONE';
}

export function buildMacroContextV2(payload: MacroContextPayload): MacroContextV2Payload {
  return {
    schema_version: '2.0.0',
    generated_at_utc: payload.generated_at_utc,
    timezone: payload.timezone,
    symbol: payload.symbol,
    base: payload.base,
    quote: payload.quote,
    research_context: {
      research_status: payload.decision_status,
      research_direction: getResearchDirection(payload.decision_status, payload.fundamental_bias),
      direction_semantics: 'FUNDAMENTAL_BIAS_NOT_TRADE_SIGNAL',
      fundamental_bias: payload.fundamental_bias,
      bias_score: payload.bias_score,
      directional_verdict: payload.directionalVerdict,
      confidence: payload.confidence,
      confidence_basis: payload.confidence_basis,
      macro_regime: payload.macro_regime,
      macro_risk_regime: payload.macroRiskRegime,
      macro_conviction_score: payload.macroConvictionScore,
      macro_conviction_blockers: payload.macroConvictionBlockers,
      regime_alignment: payload.regimeAlignment,
      volatility_regime: payload.volatilityRegime,
      vix_risk_multiplier: payload.vixRiskMultiplier,
      liquidity_window: payload.liquidityWindow,
      liquidity_window_active: payload.liquidityWindowActive,
      active_session: payload.activeSession,
      news_lockout_active: payload.newsLockoutActive,
      calendar_verified: payload.calendar_verified,
      event_risk_status: payload.event_risk_status,
      news_lockout: payload.news_lockout,
      next_catalyst: payload.next_catalyst,
      currency_strength: payload.currencyStrength,
      symbols: payload.symbols,
      research_objectives: payload.research_objectives,
      strategy_validation: payload.strategy_validation,
      point_in_time_integrity: payload.point_in_time_integrity,
      policy_diff_bps: payload.policy_diff_bps,
      real_policy_rate_diff_bps: payload.real_policy_rate_diff_bps,
      real_yield_diff_bps: payload.real_yield_diff_bps,
      two_year_yield_diff_bps: payload.two_year_yield_diff_bps,
      cot_percentile_diff: payload.cot_percentile_diff,
      cross_asset_confirmation: payload.cross_asset_confirmation,
      invalidation_triggers: payload.invalidation_triggers,
      provenance: payload.provenance,
      disclaimer: payload.disclaimer,
    },
    execution_clearance: {
      authorized: payload.allowedToTrade,
      execution_status: payload.deskStatus,
      direction: payload.allowedDirection,
      kill_switch_active: payload.killSwitchActive,
      kill_switch_reason: payload.killSwitchReason,
      risk_limit_pct: payload.maxRiskPct,
      active_session_wat: payload.activeSessionWat,
      lockout_reason: payload.deskLockoutReason,
      sovereign_shield: payload.sovereignShield,
      sovereign_shield_status: payload.sovereignShield.status,
      sovereign_max_risk_pct: payload.sovereignShield.maxAllowedRiskPct,
      sovereign_shield_blocked: payload.sovereignShield.status === 'BLACK_SWAN_LOCKOUT'
        || payload.sovereignShield.maxAllowedRiskPct <= 0,
      daily_governance: payload.daily_governance,
    },
  };
}
