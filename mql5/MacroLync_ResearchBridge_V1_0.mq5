#property strict
#property version "1.00"
#property description "MacroLync read-only research snapshot distributor. Timer-polled; no trading functions."

#include <MacroLync_ResearchCache.mqh>

input string InpMacroLyncBaseUrl = "https://fidulync.vercel.app";
input string InpMacroApiToken = "";
input string InpResearchSymbols = "EURUSD,USDJPY,GBPUSD,XAUUSD";
input int InpPollSeconds = 60;
input int InpHttpTimeoutMs = 5000;
input int InpMaxSnapshotBytes = 65536;

string MLR_Trim(string value)
{
   StringTrimLeft(value);
   StringTrimRight(value);
   return value;
}

string MLR_ReadResponseScalar(string json, string key)
{
   return MLR_ReadJsonScalar(json, key);
}

bool MLR_IsValidSymbol(string symbol)
{
   StringToUpper(symbol);
   if(StringLen(symbol) != 6) return false;
   for(int i = 0; i < 6; i++)
   {
      ushort ch = StringGetCharacter(symbol, i);
      if(ch < 'A' || ch > 'Z') return false;
   }
   return true;
}

bool MLR_HttpGet(string url, string &response)
{
   response = "";
   char requestData[];
   char result[];
   string responseHeaders;
   string headers = "Authorization: Bearer " + InpMacroApiToken + "\r\nAccept: application/json\r\n";
   ArrayResize(requestData, 0);

   int timeout = (int)MathMax(1000, MathMin(5000, InpHttpTimeoutMs));
   ResetLastError();
   // Advanced WebRequest overload: custom headers, bounded timeout, empty GET body.
   int status = WebRequest("GET", url, headers, timeout, requestData, result, responseHeaders);
   if(status != 200)
   {
      PrintFormat("MacroLync research request failed: HTTP %d, terminal error %d.", status, GetLastError());
      return false;
   }

   int responseBytes = ArraySize(result);
   if(responseBytes <= 0 || responseBytes > InpMaxSnapshotBytes)
   {
      PrintFormat("MacroLync research response rejected: invalid size %d bytes.", responseBytes);
      return false;
   }

   response = CharArrayToString(result, 0, -1, CP_UTF8);
   return response != "";
}

bool MLR_WriteSnapshot(string symbol, string payload)
{
   string finalName = MLR_CacheFileName(symbol);
   string tempName = finalName + "." + IntegerToString((long)TimeLocal())
      + "." + IntegerToString((long)ChartID()) + ".tmp";

   int handle = FileOpen(tempName, FILE_WRITE | FILE_TXT | FILE_COMMON, 0, CP_UTF8);
   if(handle == INVALID_HANDLE)
   {
      PrintFormat("MacroLync could not open local research cache for %s; error %d.", symbol, GetLastError());
      return false;
   }

   uint written = FileWriteString(handle, payload);
   FileFlush(handle);
   FileClose(handle);
   if(written == 0)
   {
      FileDelete(tempName, FILE_COMMON);
      PrintFormat("MacroLync wrote an empty research cache for %s.", symbol);
      return false;
   }

   // Both source and destination are in FILE_COMMON. Replace only after the new file is closed.
   if(!FileMove(tempName, FILE_COMMON, finalName, FILE_COMMON | FILE_REWRITE))
   {
      int error = GetLastError();
      FileDelete(tempName, FILE_COMMON);
      PrintFormat("MacroLync could not publish the complete research snapshot for %s; error %d.", symbol, error);
      return false;
   }
   return true;
}

bool MLR_PollSymbol(string symbol)
{
   StringToUpper(symbol);
   if(!MLR_IsValidSymbol(symbol)) return false;

   string base = MLR_Trim(InpMacroLyncBaseUrl);
   while(StringLen(base) > 0 && StringSubstr(base, StringLen(base) - 1, 1) == "/")
      base = StringSubstr(base, 0, StringLen(base) - 1);
   if(base == "" || StringLen(InpMacroApiToken) < 32) return false;

   string response;
   string url = base + "/api/v4/research-context?symbol=" + symbol;
   if(!MLR_HttpGet(url, response)) return false;

   if(MLR_ReadResponseScalar(response, "schema_version") != "4.0.0"
      || MLR_ReadResponseScalar(response, "symbol") != symbol
      || MLR_ReadResponseScalar(response, "generated_at_unix") == ""
      || StringFind(response, "\"research_context\":") < 0)
   {
      PrintFormat("MacroLync rejected an invalid research snapshot for %s; previous cache retained.", symbol);
      return false;
   }

   long generatedAt = (long)StringToInteger(MLR_ReadResponseScalar(response, "generated_at_unix"));
   if(generatedAt <= 0 || generatedAt > (long)TimeGMT() + 30)
   {
      PrintFormat("MacroLync rejected an invalid research timestamp for %s; previous cache retained.", symbol);
      return false;
   }

   if(!MLR_WriteSnapshot(symbol, response)) return false;
   return true;
}

void MLR_Poll()
{
   if(StringLen(InpMacroApiToken) < 32)
   {
      Print("MacroLync research bridge requires a dedicated API client token of at least 32 characters.");
      return;
   }

   string symbols[];
   int count = StringSplit(InpResearchSymbols, ',', symbols);
   if(count <= 0)
   {
      Print("MacroLync research bridge has no configured symbols.");
      return;
   }

   for(int i = 0; i < count; i++)
   {
      string symbol = MLR_Trim(symbols[i]);
      StringToUpper(symbol);
      if(!MLR_PollSymbol(symbol))
         PrintFormat("MacroLync research snapshot for %s was not refreshed; existing cache, if any, is unchanged.", symbol);
   }
}

int OnInit()
{
   int pollSeconds = (int)MathMax(60, InpPollSeconds);
   if(InpPollSeconds < 60)
      Print("MacroLync research bridge cadence is clamped to 60 seconds.");
   EventSetTimer(pollSeconds);
   Print("MacroLync research bridge initialized in read-only, timer-polled mode.");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   MLR_Poll();
}
