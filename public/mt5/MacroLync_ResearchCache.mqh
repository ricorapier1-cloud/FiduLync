#ifndef MACROLYNC_RESEARCH_CACHE_MQH
#define MACROLYNC_RESEARCH_CACHE_MQH

// Network-free reader for snapshots written by MacroLync_ResearchBridge_V1_0.mq5.
// This include exposes research context only. It does not authorize, reject,
// reduce, pause, size, open, modify or close trades.

string MLR_CacheFileName(string symbol)
{
   StringToUpper(symbol);
   return "MacroLync_Research_" + symbol + ".json";
}

string MLR_ReadJsonScalar(string json, string key)
{
   string needle = "\"" + key + "\"";
   int keyPosition = StringFind(json, needle);
   if(keyPosition < 0) return "";

   int colon = StringFind(json, ":", keyPosition + StringLen(needle));
   if(colon < 0) return "";

   int start = colon + 1;
   while(start < StringLen(json) && StringGetCharacter(json, start) <= 32) start++;
   if(start >= StringLen(json)) return "";

   if(StringGetCharacter(json, start) == '"')
   {
      int end = StringFind(json, "\"", start + 1);
      if(end < 0) return "";
      return StringSubstr(json, start + 1, end - start - 1);
   }

   int end = start;
   while(end < StringLen(json))
   {
      ushort ch = StringGetCharacter(json, end);
      if(ch == ',' || ch == '}' || ch == ']' || ch <= 32) break;
      end++;
   }
   return StringSubstr(json, start, end - start);
}

bool MLR_ReadResearchSnapshot(string symbol, string &payload, long &generatedAtUnix)
{
   payload = "";
   generatedAtUnix = 0;
   StringToUpper(symbol);
   if(StringLen(symbol) != 6) return false;

   int handle = FileOpen(MLR_CacheFileName(symbol), FILE_READ | FILE_TXT | FILE_COMMON | FILE_SHARE_READ, 0, CP_UTF8);
   if(handle == INVALID_HANDLE) return false;

   payload = FileReadString(handle);
   FileClose(handle);
   StringTrimLeft(payload);
   StringTrimRight(payload);

   if(payload == ""
      || MLR_ReadJsonScalar(payload, "schema_version") != "4.0.0"
      || MLR_ReadJsonScalar(payload, "symbol") != symbol
      || StringFind(payload, "\"research_context\":") < 0)
   {
      payload = "";
      return false;
   }

   string timestamp = MLR_ReadJsonScalar(payload, "generated_at_unix");
   generatedAtUnix = (long)StringToInteger(timestamp);
   if(generatedAtUnix <= 0)
   {
      payload = "";
      return false;
   }
   return true;
}

bool MLR_IsResearchSnapshotFresh(long generatedAtUnix, int maxAgeSeconds)
{
   if(generatedAtUnix <= 0 || maxAgeSeconds <= 0) return false;
   long now = (long)TimeGMT();
   if(generatedAtUnix > now + 30) return false;
   return (now - generatedAtUnix) <= maxAgeSeconds;
}

bool MLR_GetFreshResearchSnapshot(string symbol, string &payload, long &generatedAtUnix, int maxAgeSeconds)
{
   if(!MLR_ReadResearchSnapshot(symbol, payload, generatedAtUnix)) return false;
   if(!MLR_IsResearchSnapshotFresh(generatedAtUnix, maxAgeSeconds))
   {
      payload = "";
      return false;
   }
   return true;
}

#endif // MACROLYNC_RESEARCH_CACHE_MQH
