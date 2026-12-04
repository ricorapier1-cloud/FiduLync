//+------------------------------------------------------------------+
//| MacroLyncBridge.mqh                                              |
//| Read-only macro context bridge for MT5 Expert Advisors           |
//+------------------------------------------------------------------+
#ifndef MACRO_LYNC_BRIDGE_MQH
#define MACRO_LYNC_BRIDGE_MQH
#include "QuantCoreEconomicCalendar.mqh"
#property strict
#property version "2.00"

input group "=== MacroLync Read-Only Macro Context ==="
input string InpMacroEndpoint = "https://fidulync.vercel.app/api/v1/macro-context";
input string InpMacroApiToken = ""; // Set to the server-side MACRO_API_TOKEN value
input string InpMt5IngestToken = ""; // Set when MT5_ACCOUNT_INGEST_TOKEN is configured
input int    InpMacroTimeoutMs = 3000;
input int    InpMacroContextMaxAgeSeconds = 180;
input int    InpMt5HeartbeatIntervalSeconds = 60;
input bool   InpEnableRolloverShield = true; // EA-side execution safeguard only

struct MacroLyncMacroContext
{
   string symbol;
   string research_status;
   string research_direction;
   string fundamental_bias;
   string macro_regime;
   string decision_status;
   string confidence;
   int    bias_score;
   bool   has_bias_score;
   string directional_verdict;
   bool   allowed_to_trade;
   string desk_status;
   bool   global_kill_switch_active;
   string allowed_direction;
   double max_risk_pct;
   int    macro_conviction_score;
   bool   has_macro_conviction_score;
   string volatility_regime;
   string generated_at_utc;
   string active_session_wat;
   string desk_lockout_reason;
   bool   news_lockout_active;
   string active_session;
   string macro_risk_regime;
   string sovereign_shield_status;
   double sovereign_max_risk_pct;
   bool   sovereign_shield_blocked;
   bool   calendar_verified;
   bool   native_calendar_verified;
   bool   native_event_lockout;
   string native_calendar_status;
   string event_risk_status;
   bool   news_lockout;
   string next_catalyst_title;
   string next_catalyst_utc;
   string source_mode;
   string calendar_source;
   string cot_source;
   string as_of_utc;
   string disclaimer;
   double macro_bias_score;
   bool   has_macro_bias_score;
   string directional_regime;
   bool   event_lockout;
   string lockout_reason;
   double minutes_to_release;
   bool   has_minutes_to_release;
   double risk_multiplier;
   string global_kill_switch_reason;
   string global_kill_switch_updated_at_utc;
};

MacroLyncMacroContext g_macrolinc_context;
bool g_macrolinc_context_verified = false;
datetime g_macrolinc_last_heartbeat_time = 0;
datetime g_macrolinc_context_received_utc = 0;

string ML_JsonString(const string json, const string key)
{
   string needle = "\"" + key + "\"";
   int key_position = StringFind(json, needle);
   if(key_position < 0) return "";
   int colon = StringFind(json, ":", key_position + StringLen(needle));
   if(colon < 0) return "";
   int start = colon + 1;
   while(start < StringLen(json) && StringGetCharacter(json, start) <= 32) start++;
   if(start >= StringLen(json) || StringGetCharacter(json, start) != '"') return "";
   start++;
   int end = start;
   bool escaped = false;
   while(end < StringLen(json))
   {
      ushort ch = StringGetCharacter(json, end);
      if(ch == '"' && !escaped) break;
      if(ch == '\\' && !escaped) escaped = true;
      else escaped = false;
      end++;
   }
   if(end >= StringLen(json)) return "";
   return StringSubstr(json, start, end - start);
}

bool ML_IsJsonNumber(const string value)
{
   if(StringLen(value) == 0) return false;
   bool has_digit = false;
   bool has_decimal = false;
   for(int i = 0; i < StringLen(value); i++)
   {
      ushort ch = StringGetCharacter(value, i);
      if(ch >= '0' && ch <= '9')
      {
         has_digit = true;
         continue;
      }
      if(ch == '.' && !has_decimal && i > 0)
      {
         has_decimal = true;
         continue;
      }
      if(ch == '-' && i == 0) continue;
      return false;
   }
   return has_digit;
}

string ML_JsonScalar(const string json, const string key)
{
   string needle = "\"" + key + "\"";
   int key_position = StringFind(json, needle);
   if(key_position < 0) return "";
   int colon = StringFind(json, ":", key_position + StringLen(needle));
   if(colon < 0) return "";
   int start = colon + 1;
   while(start < StringLen(json) && StringGetCharacter(json, start) <= 32) start++;
   if(start >= StringLen(json)) return "";
   int end = start;
   while(end < StringLen(json))
   {
      ushort ch = StringGetCharacter(json, end);
      if(ch == ',' || ch == '}' || ch <= 32) break;
      end++;
   }
   return StringSubstr(json, start, end - start);
}

string ML_ResponseToString(const char &source[])
{
   int length = ArraySize(source);
   if(length <= 0) return "";
   uchar utf8_data[];
   if(ArrayResize(utf8_data, length) != length) return "";
   for(int i = 0; i < length; i++) utf8_data[i] = (uchar)source[i];
   return CharArrayToString(utf8_data, 0, length, CP_UTF8);
}

string ML_BaseUrl(string endpoint)
{
   StringTrimLeft(endpoint);
   StringTrimRight(endpoint);
   while(StringLen(endpoint) > 0 && StringSubstr(endpoint, StringLen(endpoint) - 1, 1) == "/")
      endpoint = StringSubstr(endpoint, 0, StringLen(endpoint) - 1);
   return endpoint;
}

bool ML_IsAllowedBias(const string value)
{
   return value == "BULLISH" || value == "BEARISH" || value == "NEUTRAL" || value == "STRONG_BULLISH" || value == "STRONG_BEARISH";
}

bool ML_FetchMacroContext(const string symbol, const string endpoint, const string token,
                          MacroLyncMacroContext &context, const int timeout_ms)
{
   context.symbol = symbol;
   context.research_status = "INSUFFICIENT_EVIDENCE";
   context.research_direction = "NONE";
   context.fundamental_bias = "NEUTRAL";
   context.macro_regime = "INSUFFICIENT_EVIDENCE";
   context.decision_status = "INSUFFICIENT_EVIDENCE";
   context.confidence = "INSUFFICIENT_EVIDENCE";
   context.bias_score = 0;
   context.has_bias_score = false;
   context.directional_verdict = "INSUFFICIENT_EVIDENCE";
   context.allowed_to_trade = false;
   context.desk_status = "LOCKOUT";
   context.global_kill_switch_active = true;
   context.allowed_direction = "NONE";
   context.max_risk_pct = 0.0;
   context.macro_conviction_score = 0;
   context.has_macro_conviction_score = false;
   context.volatility_regime = "UNAVAILABLE";
   context.generated_at_utc = "";
   context.active_session_wat = "OFF_SESSION";
   context.desk_lockout_reason = "Unverified or unavailable macro context";
   context.news_lockout_active = true;
   context.active_session = "CLOSED";
   context.macro_risk_regime = "INSUFFICIENT_EVIDENCE";
   context.sovereign_shield_status = "UNVERIFIED";
   context.sovereign_max_risk_pct = 0.0;
   context.sovereign_shield_blocked = true;
   context.calendar_verified = false;
   context.event_risk_status = "UNVERIFIED_CALENDAR";
   context.news_lockout = true;
   context.next_catalyst_title = "";
   context.next_catalyst_utc = "";
   context.source_mode = "fallback";
   context.calendar_source = "unavailable";
   context.cot_source = "unavailable";
   context.as_of_utc = "";
   context.disclaimer = "Read-only macroeconomic intelligence. No technical analysis or broker order execution.";
   context.macro_bias_score = 0.0;
   context.has_macro_bias_score = false;
   context.directional_regime = "INSUFFICIENT_EVIDENCE";
   context.event_lockout = true;
   context.lockout_reason = "Unverified or unavailable macro context";
   context.next_catalyst_utc = "";
   context.minutes_to_release = 0.0;
   context.has_minutes_to_release = false;
   context.risk_multiplier = 0.0;
   context.global_kill_switch_reason = "";
   context.global_kill_switch_updated_at_utc = "";

   string root = ML_BaseUrl(endpoint);
   int v1_route = StringFind(root, "/api/v1/macro-context");
   int v2_route = StringFind(root, "/api/v2/macro-context");
   if(v2_route >= 0)
      root = StringSubstr(root, 0, v2_route) + "/api/v1/macro-context";
   else if(v1_route < 0)
      root += "/api/v1/macro-context";
   string normalized_symbol = symbol;
   StringToUpper(normalized_symbol);
   if(root == "" || StringLen(token) < 32 || normalized_symbol == "") return false;

   string url = root + "?symbol=" + normalized_symbol;
   string headers = "Authorization: Bearer " + token + "\r\nAccept: application/json\r\n";
   char request_data[];
   char response_data[];
   string response_headers;
   ArrayResize(request_data, 0);

   ResetLastError();
   int status = WebRequest("GET", url, headers, timeout_ms, request_data, response_data, response_headers);
   int error_code = GetLastError();
   if(status != 200)
   {
      PrintFormat("MacroLync macro-context request returned HTTP %d (GetLastError=%d).", status, error_code);
      return false;
   }

   string response = ML_ResponseToString(response_data);
   StringTrimLeft(response);
   StringTrimRight(response);
   if(response == "") return false;

   string response_symbol = ML_JsonString(response, "symbol");
   string schema_version = ML_JsonString(response, "schema_version");
   string bias = ML_JsonString(response, "fundamental_bias");
   string regime = ML_JsonString(response, "macro_regime");
   string decision = ML_JsonString(response, "research_status");
   if(decision == "") decision = ML_JsonString(response, "decision_status");
   string research_direction = ML_JsonString(response, "research_direction");
   string confidence = ML_JsonString(response, "confidence");
   string score = ML_JsonScalar(response, "biasScore");
   if(score == "") score = ML_JsonScalar(response, "bias_score");
   string directional = ML_JsonString(response, "directional_verdict");
   if(directional == "") directional = ML_JsonString(response, "directionalVerdict");
   string allowed = ML_JsonScalar(response, "authorized");
   if(allowed == "") allowed = ML_JsonScalar(response, "allowedToTrade");
   string global_kill_switch = ML_JsonScalar(response, "kill_switch_active");
   if(global_kill_switch == "") global_kill_switch = ML_JsonScalar(response, "killSwitchActive");
   string allowed_direction = ML_JsonString(response, "direction");
   if(allowed_direction == "") allowed_direction = ML_JsonString(response, "allowedDirection");
   string macro_score = ML_JsonScalar(response, "macro_conviction_score");
   if(macro_score == "") macro_score = ML_JsonScalar(response, "macroConvictionScore");
   string volatility_regime = ML_JsonString(response, "volatility_regime");
   if(volatility_regime == "") volatility_regime = ML_JsonString(response, "volatilityRegime");
   string generated_at = ML_JsonString(response, "generated_at_utc");
   string news_active = ML_JsonScalar(response, "news_lockout_active");
   if(news_active == "") news_active = ML_JsonScalar(response, "newsLockoutActive");
   string active_session = ML_JsonString(response, "active_session");
   if(active_session == "") active_session = ML_JsonString(response, "activeSession");
   string macro_risk_regime = ML_JsonString(response, "macro_risk_regime");
   if(macro_risk_regime == "") macro_risk_regime = ML_JsonString(response, "macroRiskRegime");
   string shield_status = ML_JsonString(response, "sovereign_shield_status");
   if(shield_status == "") shield_status = ML_JsonString(response, "status");
   string shield_max_risk = ML_JsonScalar(response, "sovereign_max_risk_pct");
   if(shield_max_risk == "") shield_max_risk = ML_JsonScalar(response, "maxAllowedRiskPct");
   string calendar = ML_JsonScalar(response, "calendar_verified");
   string news = ML_JsonScalar(response, "news_lockout");
   string event_status = ML_JsonString(response, "event_risk_status");
   string source_mode = ML_JsonString(response, "source_mode");
   string calendar_source = ML_JsonString(response, "calendar_source");
   string cot_source = ML_JsonString(response, "cot_source");
   string as_of = ML_JsonString(response, "as_of_utc");
   string macro_bias_score = ML_JsonScalar(response, "macro_bias_score");
   string directional_regime = ML_JsonString(response, "directional_regime");
   string event_lockout = ML_JsonScalar(response, "event_lockout");
   string lockout_reason = ML_JsonString(response, "lockout_reason");
   string next_catalyst_utc = ML_JsonString(response, "next_catalyst_utc");
   string minutes_to_release = ML_JsonScalar(response, "minutes_to_release");
   string risk_multiplier = ML_JsonScalar(response, "risk_multiplier");
   string global_kill_switch_reason = ML_JsonString(response, "reason");
   string global_kill_switch_updated_at_utc = ML_JsonString(response, "updated_at_utc");
   string global_kill_switch_active = ML_JsonScalar(response, "active");

   if(response_symbol != normalized_symbol || (schema_version != "1.0.0" && schema_version != "2.0.0")
      || !ML_IsAllowedBias(bias) || regime == ""
      || (research_direction != "" && research_direction != "BUY" && research_direction != "SELL" && research_direction != "NONE")
      || (decision != "INSUFFICIENT_EVIDENCE" && decision != "RESEARCH_CONTEXT_AVAILABLE")
      || (confidence != "HIGH" && confidence != "MODERATE" && confidence != "LOW" && confidence != "INSUFFICIENT_EVIDENCE")
      || (calendar != "true" && calendar != "false")
      || (news != "true" && news != "false")
      || (allowed != "true" && allowed != "false")
      || (global_kill_switch != "true" && global_kill_switch != "false")
      || (allowed_direction != "BUY" && allowed_direction != "SELL" && allowed_direction != "NONE")
      || (volatility_regime != "NORMAL" && volatility_regime != "ELEVATED" && volatility_regime != "CRISIS" && volatility_regime != "UNAVAILABLE")
      || generated_at == ""
      || (news_active != "true" && news_active != "false")
      || (active_session != "LONDON" && active_session != "NY" && active_session != "CLOSED")
      || (directional != "BULLISH" && directional != "BEARISH" && directional != "NEUTRAL" && directional != "INSUFFICIENT_EVIDENCE")
      || macro_risk_regime == ""
      || (event_status != "PROVIDER_CALENDAR" && event_status != "PAIR_EVENT_LOCKOUT"
         && event_status != "UNVERIFIED_CALENDAR" && event_status != "DELEGATED_TO_MT5_EA")
      || (source_mode != "fallback" && source_mode != "provider" && source_mode != "partial")
      || (calendar_source != "unavailable" && calendar_source != "reference" && calendar_source != "provider")
      || (cot_source != "unavailable" && cot_source != "provider") || as_of == "")
   {
      Print("MacroLync macro-context payload failed schema validation; EA must abstain.");
      return false;
   }
   if((directional_regime != "BULLISH" && directional_regime != "BEARISH"
       && directional_regime != "NEUTRAL" && directional_regime != "INSUFFICIENT_EVIDENCE")
      || (event_lockout != "true" && event_lockout != "false")
      || (global_kill_switch_active != "true" && global_kill_switch_active != "false")
      || (risk_multiplier != "0" && risk_multiplier != "0.0" && risk_multiplier != "0.5"
          && risk_multiplier != "1" && risk_multiplier != "1.0")
      || (macro_bias_score != "null" && !ML_IsJsonNumber(macro_bias_score))
      || (minutes_to_release != "null" && !ML_IsJsonNumber(minutes_to_release))
      || global_kill_switch_updated_at_utc == "")
   {
      Print("MacroLync governance payload failed validation; EA must abstain.");
      return false;
   }

   context.symbol = response_symbol;
   context.research_status = decision;
   context.research_direction = research_direction;
   if(context.research_direction == "")
   {
      if(decision == "RESEARCH_CONTEXT_AVAILABLE" && StringFind(bias, "BULLISH") >= 0)
         context.research_direction = "BUY";
      else if(decision == "RESEARCH_CONTEXT_AVAILABLE" && StringFind(bias, "BEARISH") >= 0)
         context.research_direction = "SELL";
      else
         context.research_direction = "NONE";
   }
   context.fundamental_bias = bias;
   context.macro_regime = regime;
   context.decision_status = decision;
   context.confidence = confidence;
   context.has_bias_score = score != "" && score != "null";
   context.bias_score = context.has_bias_score ? (int)StringToInteger(score) : 0;
   if(context.has_bias_score && (context.bias_score < -100 || context.bias_score > 100)) return false;
   context.directional_verdict = directional;
   context.allowed_direction = allowed_direction;
   context.generated_at_utc = generated_at;
   context.has_macro_conviction_score = macro_score != "" && macro_score != "null";
   context.macro_conviction_score = context.has_macro_conviction_score ? (int)StringToInteger(macro_score) : 0;
   if(context.has_macro_conviction_score && (context.macro_conviction_score < 0 || context.macro_conviction_score > 100)) return false;
   context.volatility_regime = volatility_regime;
   bool delegated_event_risk = event_status == "DELEGATED_TO_MT5_EA";
   context.news_lockout_active = delegated_event_risk ? false : news_active == "true";
   context.active_session = active_session;
   context.macro_risk_regime = macro_risk_regime;
   context.calendar_verified = calendar == "true";
   context.event_risk_status = event_status;
   context.news_lockout = delegated_event_risk ? decision == "INSUFFICIENT_EVIDENCE"
      : context.news_lockout_active || news == "true" || !context.calendar_verified || decision == "INSUFFICIENT_EVIDENCE";
   context.desk_status = ML_JsonString(response, "execution_status");
   if(context.desk_status == "") context.desk_status = ML_JsonString(response, "deskStatus");
   string risk_limit = ML_JsonScalar(response, "risk_limit_pct");
   if(risk_limit == "") risk_limit = ML_JsonScalar(response, "maxRiskPct");
   context.max_risk_pct = StringToDouble(risk_limit);
   context.active_session_wat = ML_JsonString(response, "active_session_wat");
   if(context.active_session_wat == "") context.active_session_wat = ML_JsonString(response, "activeSessionWat");
   context.desk_lockout_reason = ML_JsonString(response, "lockout_reason");
   if(context.desk_lockout_reason == "") context.desk_lockout_reason = ML_JsonString(response, "deskLockoutReason");
   context.allowed_to_trade = allowed == "true" && !context.news_lockout;
   context.global_kill_switch_active = context.global_kill_switch_active || global_kill_switch == "true";
   if(context.global_kill_switch_active && context.risk_multiplier != 0.0)
      return false;
   if(context.global_kill_switch_active) context.allowed_to_trade = false;
   context.sovereign_shield_status = shield_status == "" ? "UNVERIFIED" : shield_status;
   context.sovereign_max_risk_pct = StringToDouble(shield_max_risk);
   string shield_blocked = ML_JsonScalar(response, "sovereign_shield_blocked");
   context.sovereign_shield_blocked = shield_blocked == "true" || shield_status == "BLACK_SWAN_LOCKOUT"
      || shield_max_risk == "" || context.sovereign_max_risk_pct <= 0.0;
   if(context.sovereign_shield_blocked) context.allowed_to_trade = false;
   if(context.desk_status != "CLEARED" && context.desk_status != "HALF_RISK" && context.desk_status != "LOCKOUT") return false;
   if(context.active_session_wat != "LONDON" && context.active_session_wat != "NEW_YORK" && context.active_session_wat != "OFF_SESSION") return false;
   if(context.max_risk_pct < 0.0 || context.max_risk_pct > 1.0) return false;
   if(context.global_kill_switch_active && (context.max_risk_pct != 0.0 || context.desk_status != "LOCKOUT")) return false;
   if(context.allowed_to_trade && context.allowed_direction == "NONE") return false;
   if(!context.allowed_to_trade && context.allowed_direction != "NONE") return false;
   if(context.desk_status == "LOCKOUT" && context.max_risk_pct != 0.0) return false;
   if(context.desk_status == "CLEARED" && context.max_risk_pct <= 0.0) return false;
   if(context.desk_status == "HALF_RISK" && context.max_risk_pct > 0.5) return false;
   context.next_catalyst_title = ML_JsonString(response, "title");
   context.next_catalyst_utc = ML_JsonString(response, "scheduled_at_utc");
   context.source_mode = source_mode;
   context.calendar_source = calendar_source;
   context.cot_source = cot_source;
   context.as_of_utc = as_of;
   context.disclaimer = ML_JsonString(response, "disclaimer");
   context.has_macro_bias_score = macro_bias_score != "null";
   context.macro_bias_score = context.has_macro_bias_score ? StringToDouble(macro_bias_score) : 0.0;
   if(context.has_macro_bias_score
      && (!MathIsValidNumber(context.macro_bias_score) || context.macro_bias_score < -100.0 || context.macro_bias_score > 100.0))
      return false;
   context.directional_regime = directional_regime;
   context.event_lockout = event_lockout == "true";
   context.lockout_reason = lockout_reason;
   context.next_catalyst_utc = next_catalyst_utc;
   context.has_minutes_to_release = minutes_to_release != "null";
   context.minutes_to_release = context.has_minutes_to_release ? StringToDouble(minutes_to_release) : 0.0;
   if(context.has_minutes_to_release && !MathIsValidNumber(context.minutes_to_release)) return false;
   context.risk_multiplier = StringToDouble(risk_multiplier);
   if(!MathIsValidNumber(context.risk_multiplier) || context.risk_multiplier < 0.0 || context.risk_multiplier > 1.0)
      return false;
   context.global_kill_switch_active = global_kill_switch_active == "true";
   context.global_kill_switch_reason = global_kill_switch_reason;
   context.global_kill_switch_updated_at_utc = global_kill_switch_updated_at_utc;
   if(context.directional_regime == "INSUFFICIENT_EVIDENCE"
      && (context.has_macro_bias_score || context.risk_multiplier != 0.0))
      return false;
   if((context.directional_regime == "BULLISH" && (!context.has_macro_bias_score || context.macro_bias_score <= 0.0))
      || (context.directional_regime == "BEARISH" && (!context.has_macro_bias_score || context.macro_bias_score >= 0.0))
      || (context.directional_regime == "NEUTRAL" && (!context.has_macro_bias_score || context.macro_bias_score != 0.0)))
      return false;
   if(context.event_lockout && context.risk_multiplier != 0.0) return false;
   if(context.global_kill_switch_active && context.risk_multiplier != 0.0) return false;

   // Enforce the terminal-native calendar on every bridge read, before an EA can use this context.
   // The helper caches successful responses and throttles failed retries; an unverified feed locks.
   context.native_event_lockout = QCIsEconomicEventLocked(normalized_symbol);
   context.native_calendar_verified = QCEconomicCalendarVerified();
   context.native_calendar_status = QCEventCalendarStatus();
   context.news_lockout_active = !context.native_calendar_verified || context.native_event_lockout;
   context.news_lockout = context.news_lockout_active;
   if(context.news_lockout)
   {
      context.allowed_to_trade = false;
      context.allowed_direction = "NONE";
      context.max_risk_pct = 0.0;
      context.desk_status = "LOCKOUT";
      context.desk_lockout_reason = "MT5 native economic calendar: " + context.native_calendar_status;
   }
   return true;
}

bool MacroLyncGetMacroContext(const string symbol, MacroLyncMacroContext &context)
{
   g_macrolinc_context_verified = false;
   bool fetched = ML_FetchMacroContext(symbol, InpMacroEndpoint, InpMacroApiToken, context, InpMacroTimeoutMs);
   if(fetched)
   {
      g_macrolinc_context = context;
      g_macrolinc_context_verified = true;
      g_macrolinc_context_received_utc = TimeGMT();
   }
   return fetched;
}

bool ML_MacroContextFresh()
{
   int max_age_seconds = InpMacroContextMaxAgeSeconds;
   if(max_age_seconds < 15) max_age_seconds = 15;
   datetime now = TimeGMT();
   return g_macrolinc_context_verified && g_macrolinc_context_received_utc > 0
      && now >= g_macrolinc_context_received_utc
      && now - g_macrolinc_context_received_utc <= max_age_seconds;
}

bool IsMacroTradePermitted()
{
   return ML_MacroContextFresh()
      && g_macrolinc_context.allowed_to_trade
      && !g_macrolinc_context.global_kill_switch_active
      && !g_macrolinc_context.event_lockout
      && g_macrolinc_context.directional_regime != "INSUFFICIENT_EVIDENCE"
      && g_macrolinc_context.risk_multiplier > 0.0;
}

double GetMacroRiskMultiplier()
{
   return ML_MacroContextFresh() ? g_macrolinc_context.risk_multiplier : 0.0;
}

bool ShouldEmergencyFlatten()
{
   return !ML_MacroContextFresh() || g_macrolinc_context.global_kill_switch_active;
}

bool MacroLyncHeartbeatDue()
{
   int interval_seconds = InpMt5HeartbeatIntervalSeconds;
   if(interval_seconds < 15) interval_seconds = 15;
   datetime now = TimeCurrent();
   return g_macrolinc_last_heartbeat_time == 0
      || now - g_macrolinc_last_heartbeat_time >= interval_seconds;
}

bool CheckRolloverWindow()
{
   if(!InpEnableRolloverShield) return false;
   MqlDateTime dt;
   TimeToStruct(TimeGMT(), dt);
   int total_minutes = dt.hour * 60 + dt.min;
   return total_minutes >= 1245 && total_minutes <= 1335;
}


struct MacroLyncAccountGuardian
{
   double   account_equity;
   double   account_balance;
   int      daily_closed_trades;
   int      daily_losses;
   int      open_currency_legs_count;
   datetime last_heartbeat_time;
   bool     heartbeat_posted;
   bool     kill_switch_active;
   string   kill_switch_reason;
   string   desk_status;
   string   allowed_direction;
   double   max_risk_pct;
   bool     news_lockout_active;
};

// Institutional Account Guardian: Reads true broker metrics and evaluates killswitch
bool MacroLyncEvaluateAccountGuardian(MacroLyncAccountGuardian &guardian, const double drawdown_floor_pct = 4.0, const double current_vix = -1.0)
{
   guardian.kill_switch_active = true;
   guardian.kill_switch_reason = "Broker telemetry or risk inputs are unverified";
   guardian.account_equity = AccountInfoDouble(ACCOUNT_EQUITY);
   guardian.account_balance = AccountInfoDouble(ACCOUNT_BALANCE);
   guardian.daily_closed_trades = -1;
   guardian.daily_losses = -1;
   if(!MathIsValidNumber(guardian.account_equity) || guardian.account_equity <= 0
      || !MathIsValidNumber(guardian.account_balance) || guardian.account_balance <= 0)
      return false;

   datetime startOfDay = iTime(_Symbol, PERIOD_D1, 0);
   if(startOfDay <= 0 || !HistorySelect(startOfDay, TimeCurrent()))
      return false;
   else
   {
      int deals_count = HistoryDealsTotal();
      int trades_today = 0;
      int losses_today = 0;
      for(int i = 0; i < deals_count; i++)
      {
         ulong ticket = HistoryDealGetTicket(i);
         if(ticket > 0)
         {
            long entry = HistoryDealGetInteger(ticket, DEAL_ENTRY);
            if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_INOUT)
            {
               trades_today++;
               double profit = HistoryDealGetDouble(ticket, DEAL_PROFIT);
               if(profit < 0) losses_today++;
            }
         }
      }
      guardian.daily_closed_trades = trades_today;
      guardian.daily_losses = losses_today;
   }

   guardian.open_currency_legs_count = PositionsTotal();

   double drawdown_pct = 0.0;
   if(guardian.account_balance > 0)
   {
      drawdown_pct = ((guardian.account_balance - guardian.account_equity) / guardian.account_balance) * 100.0;
   }

   guardian.kill_switch_active = false;
   guardian.kill_switch_reason = "";

   if(guardian.daily_losses >= 2)
   {
      guardian.kill_switch_active = true;
      guardian.kill_switch_reason = "Daily loss limit reached (2 losses today)";
   }
   else if(guardian.daily_closed_trades >= 2)
   {
      guardian.kill_switch_active = true;
      guardian.kill_switch_reason = "Daily maximum trade count reached (2 trades today)";
   }
   else if(drawdown_pct >= drawdown_floor_pct)
   {
      guardian.kill_switch_active = true;
      guardian.kill_switch_reason = "Sovereign Shield drawdown floor breached";
   }
   else if(current_vix >= 28.0)
   {
      guardian.kill_switch_active = true;
      guardian.kill_switch_reason = "VIX crisis lockout (VIX >= 28.0)";
   }
   else if(!MathIsValidNumber(current_vix) || current_vix < 0.0)
   {
      guardian.kill_switch_active = true;
      guardian.kill_switch_reason = "Verified CBOE VIX input unavailable";
   }

   return !guardian.kill_switch_active;
}

// JSON escaping for account identifiers supplied by the terminal.
string MacroLyncJsonEscape(string value)
{
   StringReplace(value, "\\", "\\\\");
   StringReplace(value, "\"", "\\\"");
   StringReplace(value, "\r", " ");
   StringReplace(value, "\n", " ");
   StringReplace(value, "\t", " ");
   return value;
}

string ML_NormalizeExposurePair(string symbol)
{
   StringToUpper(symbol);
   if(StringLen(symbol) < 6) return "";
   string pair = StringSubstr(symbol, 0, 6);
   for(int i = 0; i < 6; i++)
   {
      ushort ch = StringGetCharacter(pair, i);
      if(ch < 'A' || ch > 'Z') return "";
   }
   return pair;
}

bool ML_AddCurrencyExposure(string &currencies[], double &exposures[], const string currency, const double amount)
{
   for(int i = 0; i < ArraySize(currencies); i++)
   {
      if(currencies[i] == currency)
      {
         exposures[i] += amount;
         return MathIsValidNumber(exposures[i]);
      }
   }
   int size = ArraySize(currencies);
   if(ArrayResize(currencies, size + 1) != size + 1 || ArrayResize(exposures, size + 1) != size + 1)
      return false;
   currencies[size] = currency;
   exposures[size] = amount;
   return MathIsValidNumber(amount);
}

bool ML_CollectHeartbeatMetrics(string &legs_json, string &exposure_json, double &floating_pnl,
                                double &spread_points, string &spread_symbol)
{
   string legs[];
   string currencies[];
   double exposures[];
   floating_pnl = 0.0;
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) return false;
      string symbol = PositionGetString(POSITION_SYMBOL);
      double volume = PositionGetDouble(POSITION_VOLUME);
      double profit = PositionGetDouble(POSITION_PROFIT);
      double swap = PositionGetDouble(POSITION_SWAP);
      long type = PositionGetInteger(POSITION_TYPE);
      if(symbol == "" || !MathIsValidNumber(volume) || volume <= 0.0
         || !MathIsValidNumber(profit) || !MathIsValidNumber(swap))
         return false;
      floating_pnl += profit + swap;

      bool known_leg = false;
      for(int leg = 0; leg < ArraySize(legs); leg++)
         if(legs[leg] == symbol) known_leg = true;
      if(!known_leg)
      {
         int leg_count = ArraySize(legs);
         if(ArrayResize(legs, leg_count + 1) != leg_count + 1) return false;
         legs[leg_count] = symbol;
      }

      string pair = ML_NormalizeExposurePair(symbol);
      if(pair == "" || (type != POSITION_TYPE_BUY && type != POSITION_TYPE_SELL)) return false;
      double signed_volume = type == POSITION_TYPE_BUY ? volume : -volume;
      if(!ML_AddCurrencyExposure(currencies, exposures, StringSubstr(pair, 0, 3), signed_volume)
         || !ML_AddCurrencyExposure(currencies, exposures, StringSubstr(pair, 3, 3), -signed_volume))
         return false;
   }
   if(!MathIsValidNumber(floating_pnl)) return false;

   legs_json = "[";
   for(int i = 0; i < ArraySize(legs); i++)
   {
      if(i > 0) legs_json += ",";
      legs_json += "\"" + MacroLyncJsonEscape(legs[i]) + "\"";
   }
   legs_json += "]";

   exposure_json = "{";
   for(int i = 0; i < ArraySize(currencies); i++)
   {
      if(i > 0) exposure_json += ",";
      exposure_json += "\"" + currencies[i] + "\":" + DoubleToString(exposures[i], 8);
   }
   exposure_json += "}";

   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double point = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   if(!MathIsValidNumber(bid) || !MathIsValidNumber(ask) || !MathIsValidNumber(point)
      || bid <= 0.0 || ask < bid || point <= 0.0)
      return false;
   spread_points = (ask - bid) / point;
   if(!MathIsValidNumber(spread_points) || spread_points < 0.0) return false;
   spread_symbol = MacroLyncJsonEscape(_Symbol);
   return true;
}

string MacroLyncApiRoot(const string endpoint)
{
   string root = endpoint;
   int routePos = StringFind(root, "/api/");
   if(routePos >= 0) root = StringSubstr(root, 0, routePos);
   while(StringLen(root) > 0 && StringSubstr(root, StringLen(root) - 1, 1) == "/")
      root = StringSubstr(root, 0, StringLen(root) - 1);
   return root;
}

// Posts a complete, authenticated, UTC-stamped broker heartbeat.
// The MT5 account must first be registered by the account publisher and must be REAL.
bool MacroLyncPostBrokerHeartbeat(
   const string endpoint,
   const string api_token,
   MacroLyncAccountGuardian &guardian,
   const int timeout_ms = 2500
)
{
   string root = MacroLyncApiRoot(endpoint);
   string heartbeat_token = StringLen(InpMt5IngestToken) > 0 ? InpMt5IngestToken : api_token;
   if(StringLen(root) == 0 || StringLen(heartbeat_token) < 32) return false;

   string login = IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN));
   string server = MacroLyncJsonEscape(AccountInfoString(ACCOUNT_SERVER));
   string broker = MacroLyncJsonEscape(AccountInfoString(ACCOUNT_COMPANY));

   if(StringLen(login) == 0 || StringLen(server) == 0
      || guardian.account_equity <= 0 || guardian.account_balance <= 0
      || guardian.daily_closed_trades < 0 || guardian.daily_losses < 0
      || guardian.daily_losses > guardian.daily_closed_trades)
      return false;

   string legs_json;
   string exposure_json;
   string spread_symbol;
   double floating_pnl;
   double spread_points;
   if(!ML_CollectHeartbeatMetrics(legs_json, exposure_json, floating_pnl, spread_points, spread_symbol))
   {
      Print("MacroLync heartbeat telemetry is unavailable or invalid; no partial payload was sent.");
      return false;
   }

   MqlDateTime utc;
   TimeToStruct(TimeGMT(), utc);
   string timestamp_utc = StringFormat(
      "%04d-%02d-%02dT%02d:%02d:%02dZ",
      utc.year, utc.mon, utc.day, utc.hour, utc.min, utc.sec
   );

   string url = root + "/api/v1/mt5-heartbeat";
   string headers = "Content-Type: application/json\r\nAuthorization: Bearer " + heartbeat_token + "\r\n";
   string payload = StringFormat(
      "{\"login\":\"%s\",\"server\":\"%s\",\"broker\":\"%s\",\"accountEquity\":%.8f,\"accountBalance\":%.8f,\"floatingPnl\":%.8f,\"activeSpreadPoints\":%.8f,\"activeSpreadSymbol\":\"%s\",\"exposureByCurrency\":%s,\"openCurrencyLegs\":%s,\"dailyClosedTrades\":%d,\"dailyLosses\":%d,\"dailyStatsTimeBasis\":\"BROKER_SERVER_DAY\",\"timestampUtc\":\"%s\"}",
      login, server, broker,
      guardian.account_equity, guardian.account_balance, floating_pnl,
      spread_points, spread_symbol, exposure_json, legs_json,
      guardian.daily_closed_trades, guardian.daily_losses,
      timestamp_utc
   );

   char post_data[];
   char result[];
   string result_headers;
   StringToCharArray(payload, post_data, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(post_data, ArraySize(post_data) - 1);

   int status = WebRequest("POST", url, headers, timeout_ms, post_data, result, result_headers);
   if(status == 200)
   {
      guardian.last_heartbeat_time = TimeCurrent();
      guardian.heartbeat_posted = true;
      g_macrolinc_last_heartbeat_time = guardian.last_heartbeat_time;
      return true;
   }
   guardian.heartbeat_posted = false;
   PrintFormat("MacroLync heartbeat rejected: HTTP %d (GetLastError=%d).", status, GetLastError());
   return false;
}

#endif // MACRO_LYNC_BRIDGE_MQH
