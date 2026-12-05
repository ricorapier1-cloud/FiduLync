//+------------------------------------------------------------------+
//| MacroLyncEAAdapter.mqh                                           |
//| EA-neutral, read-only macro governance contract for any MQL5 EA |
//+------------------------------------------------------------------+
#ifndef MACRO_LYNC_EA_ADAPTER_MQH
#define MACRO_LYNC_EA_ADAPTER_MQH

#include "MacroLyncBridge.mqh"

enum ENUM_MACROLINC_EA_VERDICT
{
   MACROLINC_APPROVE = 0,
   MACROLINC_REDUCE  = 1,
   MACROLINC_REJECT  = 2,
   MACROLINC_ABSTAIN = 3
};

struct MacroLyncEADecision
{
   ENUM_MACROLINC_EA_VERDICT verdict;
   double risk_ceiling_pct;       // 0.50 means 0.50% of equity.
   string allowed_direction;     // BUY / SELL / NONE
   string reason_code;
   string reason;
   string research_symbol;
   datetime context_received_utc;
   bool context_verified;
};

void MacroLyncResetEADecision(MacroLyncEADecision &decision)
{
   decision.verdict = MACROLINC_ABSTAIN;
   decision.risk_ceiling_pct = 0.0;
   decision.allowed_direction = "NONE";
   decision.reason_code = "UNINITIALIZED";
   decision.reason = "No verified MacroLync governance decision.";
   decision.research_symbol = "";
   decision.context_received_utc = 0;
   decision.context_verified = false;
}

string MacroLyncResearchSymbol(const string broker_symbol)
{
   string value = broker_symbol;
   StringToUpper(value);
   if(StringLen(value) < 6) return "";
   string candidate = StringSubstr(value, 0, 6);
   for(int i = 0; i < 6; i++)
   {
      ushort ch = StringGetCharacter(candidate, i);
      if(ch < 'A' || ch > 'Z') return "";
   }
   return candidate;
}

// Call after the EA has formed its own BUY/SELL technical proposal.
// Risk uses percentage points: 0.25 means 0.25% of equity.
// This function never sends, modifies or closes broker orders.
bool MacroLyncEvaluateEA(
   const string broker_symbol,
   const string proposed_direction,
   const double requested_risk_pct,
   MacroLyncEADecision &decision
)
{
   MacroLyncResetEADecision(decision);

   string symbol = MacroLyncResearchSymbol(broker_symbol);
   string direction = proposed_direction;
   StringToUpper(direction);

   if(symbol == "" || (direction != "BUY" && direction != "SELL")
      || !MathIsValidNumber(requested_risk_pct) || requested_risk_pct <= 0.0)
   {
      decision.reason_code = "INVALID_EA_REQUEST";
      decision.reason = "A supported six-character symbol, BUY/SELL direction and positive risk percentage are required.";
      return false;
   }
   decision.research_symbol = symbol;

   MacroLyncMacroContext context;
   if(!MacroLyncGetMacroContext(symbol, context) || !ML_MacroContextFresh())
   {
      decision.reason_code = "MACRO_CONTEXT_UNVERIFIED";
      decision.reason = "MacroLync context could not be authenticated, parsed or freshness-verified. EA must abstain.";
      return false;
   }

   decision.context_verified = true;
   decision.context_received_utc = g_macrolinc_context_received_utc;

   if(context.source_mode != "provider" || !context.calendar_verified
      || !context.native_calendar_verified || context.native_calendar_status == "UNAVAILABLE")
   {
      decision.reason_code = "REQUIRED_DATA_UNVERIFIED";
      decision.reason = "Provider macro evidence and both server/native calendar verification are required.";
      return true;
   }

   if(context.global_kill_switch_active)
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "GLOBAL_KILL_SWITCH";
      decision.reason = context.global_kill_switch_reason;
      return true;
   }

   if(context.event_lockout || context.news_lockout_active || context.native_event_lockout)
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "EVENT_LOCKOUT";
      decision.reason = context.lockout_reason == "" ? "Verified economic-event lockout is active." : context.lockout_reason;
      return true;
   }

   if(context.sovereign_shield_blocked || context.sovereign_max_risk_pct <= 0.0)
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "SOVEREIGN_SHIELD_LOCKOUT";
      decision.reason = "Sovereign Shield has not granted a positive verified risk ceiling.";
      return true;
   }

   if(context.desk_status == "LOCKOUT" || !context.allowed_to_trade
      || context.allowed_direction == "NONE")
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "MACRO_GOVERNANCE_REJECT";
      decision.reason = context.desk_lockout_reason == "" ? "Macro governance has not authorized trading." : context.desk_lockout_reason;
      return true;
   }

   if(context.allowed_direction != direction)
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "DIRECTION_MISMATCH";
      decision.reason = "EA direction conflicts with MacroLync's permitted macro direction.";
      return true;
   }

   double ceiling = MathMin(context.max_risk_pct, context.sovereign_max_risk_pct);
   ceiling *= context.risk_multiplier;
   if(!MathIsValidNumber(ceiling) || ceiling <= 0.0 || ceiling > 1.0)
   {
      decision.verdict = MACROLINC_REJECT;
      decision.reason_code = "INVALID_RISK_CEILING";
      decision.reason = "MacroLync did not provide a valid positive risk ceiling.";
      return true;
   }

   decision.risk_ceiling_pct = ceiling;
   decision.allowed_direction = context.allowed_direction;

   if(requested_risk_pct > ceiling + 0.0000001)
   {
      decision.verdict = MACROLINC_REDUCE;
      decision.reason_code = "RISK_ABOVE_MACRO_CEILING";
      decision.reason = "Reduce EA risk to the returned MacroLync ceiling or skip the trade.";
      return true;
   }

   decision.verdict = MACROLINC_APPROVE;
   decision.reason_code = "MACRO_GATE_APPROVED";
   decision.reason = "Macro governance permits this direction within the returned risk ceiling. EA technical validation remains mandatory.";
   return true;
}

string MacroLyncEAVerdictToString(const ENUM_MACROLINC_EA_VERDICT verdict)
{
   if(verdict == MACROLINC_APPROVE) return "APPROVE";
   if(verdict == MACROLINC_REDUCE) return "REDUCE";
   if(verdict == MACROLINC_REJECT) return "REJECT";
   return "ABSTAIN";
}

#endif // MACRO_LYNC_EA_ADAPTER_MQH
