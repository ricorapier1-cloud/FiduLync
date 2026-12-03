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
input string InpMacroEndpoint = "https://fidulync.vercel.app/api/v2/macro-context";
input string InpMacroApiToken = ""; // Set to the server-side MACRO_API_TOKEN value
input string InpMt5IngestToken = ""; // Set when MT5_ACCOUNT_INGEST_TOKEN is configured
input int    InpMacroTimeoutMs = 7000;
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
};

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

   string root = ML_BaseUrl(endpoint);
   if(StringFind(root, "/api/v1/macro-context") < 0 && StringFind(root, "/api/v2/macro-context") < 0)
      root += "/api/v2/macro-context";
   string normalized_symbol = symbol;
   StringToUpper(normalized_symbol);
   if(root == "" || token == "" || normalized_symbol == "") return false;

   string url = root + "?symbol=" + normalized_symbol;
   string headers = "x-macro-key: " + token + "\r\nAccept: application/json\r\n";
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
   context.global_kill_switch_active = global_kill_switch == "true";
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
   return ML_FetchMacroContext(symbol, InpMacroEndpoint, InpMacroApiToken, context, InpMacroTimeoutMs);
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
   const int timeout_ms = 5000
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

   MqlDateTime utc;
   TimeToStruct(TimeGMT(), utc);
   string timestamp_utc = StringFormat(
      "%04d-%02d-%02dT%02d:%02d:%02dZ",
      utc.year, utc.mon, utc.day, utc.hour, utc.min, utc.sec
   );

   string url = root + "/api/v1/mt5-heartbeat";
   string headers = "Content-Type: application/json\r\nAuthorization: Bearer " + heartbeat_token + "\r\n";
   string payload = StringFormat(
      "{\"login\":\"%s\",\"server\":\"%s\",\"broker\":\"%s\",\"accountEquity\":%.2f,\"accountBalance\":%.2f,\"dailyClosedTrades\":%d,\"dailyLosses\":%d,\"dailyStatsTimeBasis\":\"BROKER_SERVER_DAY\",\"timestampUtc\":\"%s\"}",
      login, server, broker,
      guardian.account_equity, guardian.account_balance,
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
      return true;
   }
   guardian.heartbeat_posted = false;
   PrintFormat("MacroLync heartbeat rejected: HTTP %d (GetLastError=%d).", status, GetLastError());
   return false;
}

#endif // MACRO_LYNC_BRIDGE_MQH
