import { MACROLYNC_MAX_RISK_PER_TRADE_PCT } from '@/lib/quant/riskPolicy';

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

/** Deterministic proposal gate. It never creates or executes a trade. */
export function resolveMacroDecision(input: MacroDecisionInput): MacroDecisionResult {
  const abstain = (reason: string): MacroDecisionResult => ({
    decision: 'ABSTAIN',
    riskCeilingPct: 0,
    reasonCodes: [reason],
  });
  const reject = (reason: string): MacroDecisionResult => ({
    decision: 'REJECT',
    riskCeilingPct: 0,
    reasonCodes: [reason],
  });

  if (!input.researchAvailable) return abstain('RESEARCH_EVIDENCE_UNAVAILABLE');
  if (!input.pointInTimeVerified) return abstain('POINT_IN_TIME_INTEGRITY_UNVERIFIED');
  if (!input.calendarVerified) return abstain('ECONOMIC_CALENDAR_UNVERIFIED');
  if (input.killSwitchActive) return reject('GLOBAL_KILL_SWITCH_ACTIVE');
  if (input.eventLockoutActive) return reject('HIGH_IMPACT_EVENT_LOCKOUT');
  if (input.sovereignLockout) return reject('SOVEREIGN_SHIELD_LOCKOUT');
  if (!input.executionAuthorized) return abstain('EXECUTION_GOVERNANCE_NOT_CLEARED');
  if (input.permittedDirection !== input.proposedDirection) return reject('MACRO_DIRECTION_MISMATCH');
  if (!Number.isFinite(input.riskCeilingPct) || input.riskCeilingPct <= 0) {
    return reject('NO_POSITIVE_MACRO_RISK_CEILING');
  }
  const effectiveRiskCeilingPct = Math.min(
    input.riskCeilingPct,
    MACROLYNC_MAX_RISK_PER_TRADE_PCT,
  );
  if (input.requestedRiskPct > effectiveRiskCeilingPct) {
    return {
      decision: 'REDUCE',
      riskCeilingPct: effectiveRiskCeilingPct,
      reasonCodes: ['REQUESTED_RISK_ABOVE_MACRO_CEILING'],
    };
  }
  return {
    decision: 'APPROVE',
    riskCeilingPct: effectiveRiskCeilingPct,
    reasonCodes: ['MACRO_GOVERNANCE_APPROVED'],
  };
}
