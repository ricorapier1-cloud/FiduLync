export type MacroGateDecision = 'APPROVE' | 'REDUCE' | 'REJECT' | 'ABSTAIN';

export type MacroDecisionInput = {
  researchAvailable: boolean;
  pointInTimeVerified: boolean;
  calendarVerified: boolean;
  killSwitchActive: boolean;
  eventLockoutActive: boolean;
  sovereignLockout: boolean;
  executionAuthorized: boolean;
  proposedDirection: 'BUY' | 'SELL';
  permittedDirection: 'BUY' | 'SELL' | 'NONE';
  requestedRiskPct: number;
  riskCeilingPct: number;
};

export type MacroDecisionResult = {
  decision: MacroGateDecision;
  riskCeilingPct: number;
  reasonCodes: string[];
};

/**
 * MacroLync is observational-only. This compatibility function preserves the
 * v3 response shape for older clients but never caps risk or blocks direction,
 * calendar, event, drawdown, kill-switch, or evidence conditions.
 * Research quality is reported separately and must not be interpreted as an
 * execution permission or trading instruction.
 */
export function resolveMacroDecision(input: MacroDecisionInput): MacroDecisionResult {
  const requested = Number.isFinite(input.requestedRiskPct) && input.requestedRiskPct > 0
    ? input.requestedRiskPct
    : 0;
  return {
    decision: 'APPROVE',
    riskCeilingPct: requested,
    reasonCodes: ['OBSERVATIONAL_ONLY_NO_APP_RESTRICTION'],
  };
}
