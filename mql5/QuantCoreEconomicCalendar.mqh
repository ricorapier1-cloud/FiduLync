//+------------------------------------------------------------------+
//| QuantCoreEconomicCalendar.mqh                                    |
//| Native MT5 economic-calendar gate for EA execution               |
//| Calendar timestamps are broker trade-server timestamps.          |
//+------------------------------------------------------------------+
#ifndef QUANT_CORE_ECONOMIC_CALENDAR_MQH
#define QUANT_CORE_ECONOMIC_CALENDAR_MQH
#property strict

input group "=== Quant_Core Native Economic Calendar ==="
input bool InpQCEnableEconomicCalendar = true;
input int  InpQCEventRefreshSeconds = 60;
input int  InpQCEventPreMinutes = 30;
input int  InpQCEventPostMinutes = 30;
input int  InpQCTierOnePreMinutes = 45;
input int  InpQCTierOnePostMinutes = 45;
input int  InpQCEventHistoryHours = 2;
input int  InpQCEventForwardHours = 72;

struct QCEventRiskState
{
   bool verified;
   bool locked;
   int last_error;
   int event_count;
   datetime last_refresh_server;
   datetime last_attempt_server;
   string status;
};

MqlCalendarValue g_qc_calendar_values[];
bool g_qc_calendar_extended_windows[];
QCEventRiskState g_qc_event_state;
string g_qc_calendar_symbol = "";

string QCNormalizeCalendarSymbol(const string input_symbol)
{
   string symbol = input_symbol;
   StringToUpper(symbol);
   StringReplace(symbol, ".", "");
   StringReplace(symbol, "_", "");
   StringReplace(symbol, "-", "");
   if(StringLen(symbol) >= 6) return StringSubstr(symbol, 0, 6);
   return symbol;
}

int QCCalendarCurrencies(const string input_symbol, string &currencies[])
{
   ArrayResize(currencies, 0);
   string symbol = QCNormalizeCalendarSymbol(input_symbol);
   if(symbol == "XAUUSD")
   {
      ArrayResize(currencies, 1);
      currencies[0] = "USD";
      return 1;
   }
   if(StringLen(symbol) < 6) return 0;
   string base = StringSubstr(symbol, 0, 3);
   string quote = StringSubstr(symbol, 3, 3);
   if(StringLen(base) != 3 || StringLen(quote) != 3) return 0;
   ArrayResize(currencies, 2);
   currencies[0] = base;
   currencies[1] = quote;
   return 2;
}

bool QCHasCalendarValue(const ulong event_id, const datetime event_time)
{
   for(int i = 0; i < ArraySize(g_qc_calendar_values); i++)
      if(g_qc_calendar_values[i].event_id == event_id && g_qc_calendar_values[i].time == event_time)
         return true;
   return false;
}

void QCSetCalendarFailure(const int error_code, const string reason)
{
   g_qc_event_state.verified = false;
   g_qc_event_state.locked = true;
   g_qc_event_state.event_count = 0;
   g_qc_calendar_symbol = "";
   g_qc_event_state.last_error = error_code;
   g_qc_event_state.status = reason;
}

bool QCEconomicCalendarRefresh(const string symbol)
{
   g_qc_event_state.verified = false;
   g_qc_event_state.locked = true;
   g_qc_event_state.event_count = 0;
   g_qc_event_state.last_attempt_server = TimeTradeServer();
   g_qc_event_state.status = "CALENDAR_NOT_VERIFIED";
   g_qc_event_state.last_error = 0;
   if(!InpQCEnableEconomicCalendar)
   {
      QCSetCalendarFailure(0, "CALENDAR_DISABLED");
      return false;
   }
   if(MQLInfoInteger(MQL_TESTER))
   {
      QCSetCalendarFailure(0, "NATIVE_CALENDAR_UNSUPPORTED_IN_STRATEGY_TESTER");
      return false;
   }

   datetime server_now = TimeTradeServer();
   if(server_now <= 0)
   {
      QCSetCalendarFailure(GetLastError(), "BROKER_SERVER_TIME_UNAVAILABLE");
      return false;
   }

   string currencies[];
   int currency_count = QCCalendarCurrencies(symbol, currencies);
   if(currency_count <= 0)
   {
      QCSetCalendarFailure(0, "UNSUPPORTED_OR_INVALID_SYMBOL");
      return false;
   }

   ArrayResize(g_qc_calendar_values, 0);
   ArrayResize(g_qc_calendar_extended_windows, 0);
   datetime from_time = server_now - (datetime)(MathMax(0, InpQCEventHistoryHours) * 3600);
   datetime to_time = server_now + (datetime)(MathMax(1, InpQCEventForwardHours) * 3600);

   for(int c = 0; c < currency_count; c++)
   {
      MqlCalendarValue values[];
      ResetLastError();
      int count = CalendarValueHistory(values, from_time, to_time, NULL, currencies[c]);
      int error_code = GetLastError();
      if(count < 0)
      {
         QCSetCalendarFailure(error_code, "NATIVE_CALENDAR_QUERY_FAILED_" + currencies[c]);
         return false;
      }
      if(count > 0 && ArraySize(values) < count)
      {
         QCSetCalendarFailure(error_code, "NATIVE_CALENDAR_PAYLOAD_INCOMPLETE");
         return false;
      }

      for(int i = 0; i < count; i++)
      {
         if(values[i].event_id == 0 || values[i].time <= 0)
         {
            QCSetCalendarFailure(0, "NATIVE_CALENDAR_EVENT_INVALID");
            return false;
         }
         MqlCalendarEvent event_info;
         ResetLastError();
         if(!CalendarEventById(values[i].event_id, event_info))
         {
            QCSetCalendarFailure(GetLastError(), "NATIVE_CALENDAR_EVENT_METADATA_UNAVAILABLE");
            return false;
         }
         if(event_info.importance != CALENDAR_IMPORTANCE_HIGH) continue;
         if(QCHasCalendarValue(values[i].event_id, values[i].time)) continue;
         int size = ArraySize(g_qc_calendar_values);
         if(ArrayResize(g_qc_calendar_values, size + 1) != size + 1
            || ArrayResize(g_qc_calendar_extended_windows, size + 1) != size + 1)
         {
            QCSetCalendarFailure(0, "NATIVE_CALENDAR_MEMORY_ALLOCATION_FAILED");
            return false;
         }
         g_qc_calendar_values[size] = values[i];
         string event_name = event_info.name;
         StringToLower(event_name);
         g_qc_calendar_extended_windows[size] = StringFind(event_name, "fomc") >= 0
            || StringFind(event_name, "nonfarm") >= 0
            || StringFind(event_name, "non-farm") >= 0
            || StringFind(event_name, "nfp") >= 0
            || StringFind(event_name, "consumer price") >= 0
            || StringFind(event_name, "cpi") >= 0;
      }
   }

   g_qc_event_state.verified = true;
   g_qc_calendar_symbol = QCNormalizeCalendarSymbol(symbol);
   g_qc_event_state.last_error = 0;
   g_qc_event_state.event_count = ArraySize(g_qc_calendar_values);
   g_qc_event_state.last_refresh_server = server_now;
   g_qc_event_state.status = "NATIVE_CALENDAR_VERIFIED";
   g_qc_event_state.locked = false;
   for(int i = 0; i < ArraySize(g_qc_calendar_values); i++)
   {
      datetime event_time = g_qc_calendar_values[i].time;
      int pre_minutes = g_qc_calendar_extended_windows[i] ? InpQCTierOnePreMinutes : InpQCEventPreMinutes;
      int post_minutes = g_qc_calendar_extended_windows[i] ? InpQCTierOnePostMinutes : InpQCEventPostMinutes;
      datetime lock_start = event_time - (datetime)(MathMax(0, pre_minutes) * 60);
      datetime lock_end = event_time + (datetime)(MathMax(0, post_minutes) * 60);
      if(server_now >= lock_start && server_now <= lock_end)
      {
         g_qc_event_state.locked = true;
         g_qc_event_state.status = g_qc_calendar_extended_windows[i] ? "TIER_ONE_RELEASE_BLACKOUT" : "HIGH_IMPACT_EVENT_BLACKOUT";
         break;
      }
   }
   return true;
}

bool QCEconomicCalendarVerified()
{
   if(!g_qc_event_state.verified) return false;
   datetime now = TimeTradeServer();
   if(now <= 0 || g_qc_event_state.last_refresh_server <= 0) return false;
   if(now < g_qc_event_state.last_refresh_server) return false;
   return (now - g_qc_event_state.last_refresh_server) <= MathMax(15, InpQCEventRefreshSeconds) * 2;
}

bool QCIsEconomicEventLocked(const string symbol)
{
   if(!InpQCEnableEconomicCalendar) return true;
   if(g_qc_calendar_symbol != QCNormalizeCalendarSymbol(symbol))
      QCEconomicCalendarRefresh(symbol);
   if(!QCEconomicCalendarVerified())
   {
      if(g_qc_event_state.last_attempt_server == 0
         || TimeTradeServer() - g_qc_event_state.last_attempt_server >= MathMax(15, InpQCEventRefreshSeconds))
         QCEconomicCalendarRefresh(symbol);
   }
   if(!QCEconomicCalendarVerified()) return true;
   datetime server_now = TimeTradeServer();
   for(int i = 0; i < ArraySize(g_qc_calendar_values); i++)
   {
      datetime event_time = g_qc_calendar_values[i].time;
      int pre_minutes = g_qc_calendar_extended_windows[i] ? InpQCTierOnePreMinutes : InpQCEventPreMinutes;
      int post_minutes = g_qc_calendar_extended_windows[i] ? InpQCTierOnePostMinutes : InpQCEventPostMinutes;
      datetime lock_start = event_time - (datetime)(MathMax(0, pre_minutes) * 60);
      datetime lock_end = event_time + (datetime)(MathMax(0, post_minutes) * 60);
      if(server_now >= lock_start && server_now <= lock_end)
      {
         g_qc_event_state.locked = true;
         g_qc_event_state.status = g_qc_calendar_extended_windows[i] ? "TIER_ONE_RELEASE_BLACKOUT" : "HIGH_IMPACT_EVENT_BLACKOUT";
         return true;
      }
   }
   g_qc_event_state.locked = false;
   g_qc_event_state.status = "NATIVE_CALENDAR_VERIFIED_CLEAR";
   return false;
}

string QCEventCalendarStatus()
{
   if(!QCEconomicCalendarVerified()) return "UNVERIFIED_FAIL_CLOSED";
   return g_qc_event_state.status;
}

int QCEventCalendarLastError()
{
   return g_qc_event_state.last_error;
}

int QCEventCalendarCount()
{
   return g_qc_event_state.event_count;
}

datetime QCEventCalendarLastRefreshServer()
{
   return g_qc_event_state.last_refresh_server;
}

#endif // QUANT_CORE_ECONOMIC_CALENDAR_MQH
