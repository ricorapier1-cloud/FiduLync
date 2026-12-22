//+------------------------------------------------------------------+
//| MacroLyncEAAdapter.mqh                                           |
//| EA-neutral, read-only macro governance contract for any MQL5 EA |
//+------------------------------------------------------------------+
#ifndef MACRO_LYNC_EA_ADAPTER_MQH
#define MACRO_LYNC_EA_ADAPTER_MQH

#include "MacroLync_Client.mqh"

enum ENUM_MACROLYNC_EA_VERDICT
{
   MACROLYNC_APPROVE = 0,
   MACROLYNC_REDUCE  = 1,
   MACROLYNC_REJECT  = 2,
   MACROLYNC_ABSTAIN = 3
};

struct MacroLyncEADecision
{
   ENUM_MACROLYNC_EA_VERDICT verdict;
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
   decision.verdict = MACROLYNC_ABSTAIN;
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
   if(StringLen(value) != 6) return "";
   for(int i = 0; i < 6; i++)
   {
      ushort ch = StringGetCharacter(value, i);
      if(ch < 'A' || ch > 'Z') return "";
   }
   return value;
}

string MacroLyncResolveResearchSymbol(const string broker_symbol, const string explicit_research_symbol)
{
   string canonical = MacroLyncResearchSymbol(broker_symbol);
   if(canonical != "") return canonical;
   string mapped = explicit_research_symbol;
   StringToUpper(mapped);
   if(StringLen(mapped) != 6) return "";
   for(int i = 0; i < 6; i++)
   {
      ushort ch = StringGetCharacter(mapped, i);
      if(ch < 'A' || ch > 'Z') return "";
   }
   return mapped;
}

// Call after the EA has formed its own BUY/SELL technical proposal.
// Risk uses percentage points: 0.25 means 0.25% of equity.
// This function never sends, modifies or closes broker orders.
// Local-only compatibility adapter. MacroLync provides telemetry/research; it does not gate execution.
bool MacroLyncEvaluateEA(
   const string broker_symbol,
   const string proposed_direction,
   const double requested_risk_pct,
   MacroLyncEADecision &decision,
   const string explicit_research_symbol = ""
)
{
   MacroLyncResetEADecision(decision);
   string symbol = MacroLyncResolveResearchSymbol(broker_symbol, explicit_research_symbol);
   string direction = proposed_direction;
   StringToUpper(direction);
   if(symbol == "" || (direction != "BUY" && direction != "SELL")
      || !MathIsValidNumber(requested_risk_pct) || requested_risk_pct <= 0.0)
   {
      decision.reason_code = "INVALID_EA_REQUEST";
      decision.reason = "A supported symbol, BUY/SELL direction and positive risk percentage are required.";
      return false;
   }
   MacroLyncSidecarDecision sidecar;
   if(!ML_EvaluateProposal(0, symbol, direction, requested_risk_pct, sidecar))
   {
      decision.reason_code = "LOCAL_CLIENT_REQUEST_INVALID";
      decision.reason = "The local observational client could not validate the proposal shape.";
      return false;
   }
   decision.verdict = MACROLYNC_APPROVE;
   decision.risk_ceiling_pct = requested_risk_pct;
   decision.allowed_direction = "BOTH";
   decision.reason_code = "OBSERVATIONAL_ONLY_NO_APP_RESTRICTION";
   decision.reason = "MacroLync does not cap or block this proposal. Apply the EA's own independent execution and protection logic.";
   decision.research_symbol = symbol;
   decision.context_verified = false;
   decision.context_received_utc = 0;
   return true;
}

string MacroLyncEAVerdictToString(const ENUM_MACROLYNC_EA_VERDICT verdict)
{
   if(verdict == MACROLYNC_APPROVE) return "APPROVE";
   if(verdict == MACROLYNC_REDUCE) return "REDUCE";
   if(verdict == MACROLYNC_REJECT) return "REJECT";
   return "ABSTAIN";
}

#endif // MACRO_LYNC_EA_ADAPTER_MQH
