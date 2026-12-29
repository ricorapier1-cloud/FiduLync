#property strict
#property version "1.10"
#property description "MacroLync observational-only telemetry and read-only macro observer. Never trades."
#include <MacroLync_Client.mqh>

input string InpMacroLyncBaseUrl="https://fidulync.vercel.app";
input string InpMacroLyncBridgeToken="";
input string InpMacroApiKey="";
input int InpPollSeconds=60;
input int InpHttpTimeoutMs=5000;

struct ML_EA_ROW
{
   long magic;
   string symbols;
   int positions;
   double lots;
   double floating;
   int closed7d;
   double realized7d;
   int lossStreak;
};
struct ML_CLOSED_POSITION
{
   long position_id;
   long magic;
   datetime close_time;
   double net;
};
struct ML_SYMBOL_POLL
{
   string symbol;
   datetime last_attempt_gmt;
};

ML_EA_ROW rows[];
ML_CLOSED_POSITION closed_positions[];
ML_SYMBOL_POLL symbol_polls[];
string g_lock_name="";
bool g_lock_owned=false;
string g_csv_name="MacroLync_Observations.csv";

string ML_JsonEscape(string value)
{
   StringReplace(value,"\\","\\\\");
   StringReplace(value,"\"","\\\"");
   StringReplace(value,"\r","");
   StringReplace(value,"\n","");
   return value;
}
string ML_UrlEncode(string value)
{
   string out="";
   for(int i=0;i<StringLen(value);i++)
   {
      ushort c=StringGetCharacter(value,i);
      if((c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||
         c==45||c==95||c==46||c==126) out+=CharToString((uchar)c);
      else out+="%"+StringFormat("%02X",(int)c);
   }
   return out;
}
string ML_SafeLogBody(string body)
{
   StringReplace(body,"\r"," ");
   StringReplace(body,"\n"," ");
   StringReplace(body,"Bearer ","Bearer [REDACTED]");
   if(InpMacroLyncBridgeToken!="") StringReplace(body,InpMacroLyncBridgeToken,"[REDACTED]");
   if(InpMacroApiKey!="") StringReplace(body,InpMacroApiKey,"[REDACTED]");
   if(StringLen(body)>400) body=StringSubstr(body,0,400)+"...[TRUNCATED]";
   return body;
}
int ML_FindMagic(const long magic)
{
   for(int i=0;i<ArraySize(rows);i++) if(rows[i].magic==magic) return i;
   return -1;
}
int ML_EnsureMagic(const long magic)
{
   int i=ML_FindMagic(magic);
   if(i>=0) return i;
   i=ArraySize(rows);
   ArrayResize(rows,i+1);
   rows[i].magic=magic; rows[i].symbols=""; rows[i].positions=0;
   rows[i].lots=0.0; rows[i].floating=0.0; rows[i].closed7d=0;
   rows[i].realized7d=0.0; rows[i].lossStreak=0;
   return i;
}
void ML_AddSymbol(const int i,const string symbol)
{
   if(StringLen(symbol)==0) return;
   string parts[];
   int n=StringSplit(rows[i].symbols,',',parts);
   for(int j=0;j<n;j++) if(parts[j]==symbol) return;
   if(rows[i].symbols!="") rows[i].symbols+=",";
   rows[i].symbols+=symbol;
}
void ML_ResetRows()
{
   ArrayResize(rows,0);
   ArrayResize(closed_positions,0);
}
void ML_CollectOpenPositions()
{
   for(int p=0;p<PositionsTotal();p++)
   {
      ulong ticket=PositionGetTicket(p);
      if(ticket==0) continue;
      long magic=PositionGetInteger(POSITION_MAGIC);
      int i=ML_EnsureMagic(magic);
      string symbol=PositionGetString(POSITION_SYMBOL);
      rows[i].positions++;
      rows[i].lots+=PositionGetDouble(POSITION_VOLUME);
      // MT5 exposes floating profit and swap on the position. Entry commission
      // and deal fees are not exposed as position properties; broker limitation.
      rows[i].floating+=PositionGetDouble(POSITION_PROFIT)+PositionGetDouble(POSITION_SWAP);
      ML_AddSymbol(i,symbol);
   }
}
int ML_FindClosedPosition(const long position_id)
{
   for(int i=0;i<ArraySize(closed_positions);i++)
      if(closed_positions[i].position_id==position_id) return i;
   return -1;
}
void ML_CollectClosedPositions()
{
   datetime now=TimeCurrent();
   if(!HistorySelect(0,now)) { Print("MacroLync history selection failed; closed-position metrics unavailable."); return; }
   int total=HistoryDealsTotal();
   for(int d=0;d<total;d++)
   {
      ulong ticket=HistoryDealGetTicket(d);
      if(ticket==0) continue;
      long entry=HistoryDealGetInteger(ticket,DEAL_ENTRY);
      if(entry!=DEAL_ENTRY_OUT && entry!=DEAL_ENTRY_OUT_BY && entry!=DEAL_ENTRY_INOUT) continue;
      datetime close_time=(datetime)HistoryDealGetInteger(ticket,DEAL_TIME);
      if(close_time<now-7*86400) continue;
      long position_id=HistoryDealGetInteger(ticket,DEAL_POSITION_ID);
      if(position_id<=0) continue;
      int k=ML_FindClosedPosition(position_id);
      if(k<0)
      {
         k=ArraySize(closed_positions);
         ArrayResize(closed_positions,k+1);
         closed_positions[k].position_id=position_id;
         closed_positions[k].magic=HistoryDealGetInteger(ticket,DEAL_MAGIC);
         closed_positions[k].close_time=close_time;
         closed_positions[k].net=0.0;
         ML_AddSymbol(ML_EnsureMagic(closed_positions[k].magic),HistoryDealGetString(ticket,DEAL_SYMBOL));
      }
      if(close_time>closed_positions[k].close_time) closed_positions[k].close_time=close_time;
   }
   // Sum every available deal (entry and all exits) for each closed position.
   for(int d=0;d<total;d++)
   {
      ulong ticket=HistoryDealGetTicket(d);
      if(ticket==0) continue;
      long position_id=HistoryDealGetInteger(ticket,DEAL_POSITION_ID);
      int k=ML_FindClosedPosition(position_id);
      if(k<0) continue;
      closed_positions[k].net+=HistoryDealGetDouble(ticket,DEAL_PROFIT)
         +HistoryDealGetDouble(ticket,DEAL_COMMISSION)
         +HistoryDealGetDouble(ticket,DEAL_SWAP)
         +HistoryDealGetDouble(ticket,DEAL_FEE);
   }
   for(int k=0;k<ArraySize(closed_positions);k++)
   {
      int i=ML_EnsureMagic(closed_positions[k].magic);
      rows[i].closed7d++;
      rows[i].realized7d+=closed_positions[k].net;
   }
   // Loss streak: unique closed positions in reverse chronological order.
   for(int i=0;i<ArraySize(rows);i++)
   {
      bool used[];
      ArrayResize(used,ArraySize(closed_positions));
      for(int u=0;u<ArraySize(used);u++) used[u]=false;
      for(int pass=0;pass<ArraySize(closed_positions);pass++)
      {
         int newest=-1;
         datetime newest_time=0;
         for(int k=0;k<ArraySize(closed_positions);k++)
         {
            if(used[k] || closed_positions[k].magic!=rows[i].magic) continue;
            if(newest<0 || closed_positions[k].close_time>newest_time)
            { newest=k; newest_time=closed_positions[k].close_time; }
         }
         if(newest<0) break;
         used[newest]=true;
         if(closed_positions[newest].net<0.0) rows[i].lossStreak++;
         else break;
      }
   }
}
string ML_BuildPayload()
{
   string json="{\"schema_version\":\"1.0\",\"ts\":"+IntegerToString((long)TimeGMT())
      +",\"account\":"+IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))
      +",\"server\":\""+ML_JsonEscape(AccountInfoString(ACCOUNT_SERVER))
      +"\",\"currency\":\""+ML_JsonEscape(AccountInfoString(ACCOUNT_CURRENCY))
      +"\",\"balance\":"+DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE),2)
      +",\"equity\":"+DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY),2)
      +",\"margin\":"+DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN),2)
      +",\"free_margin\":"+DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE),2)
      +",\"total_open_positions\":"+IntegerToString(PositionsTotal())
      +",\"total_floating_net\":"+DoubleToString(AccountInfoDouble(ACCOUNT_PROFIT),2)
      +",\"eas\":[";
   for(int i=0;i<ArraySize(rows);i++)
   {
      if(i>0) json+=",";
      json+="{\"magic\":"+IntegerToString(rows[i].magic)+",\"symbols\":[";
      string parts[];
      int n=StringSplit(rows[i].symbols,',',parts);
      for(int j=0;j<n;j++) { if(j>0) json+=","; json+="\""+ML_JsonEscape(parts[j])+"\""; }
      json+="],\"open_positions\":"+IntegerToString(rows[i].positions)
         +",\"open_lots\":"+DoubleToString(rows[i].lots,2)
         +",\"floating_net\":"+DoubleToString(rows[i].floating,2)
         +",\"closed_deals_7d\":"+IntegerToString(rows[i].closed7d)
         +",\"realized_net_7d\":"+DoubleToString(rows[i].realized7d,2)
         +",\"loss_streak\":"+IntegerToString(rows[i].lossStreak)
         +",\"cooldown_until\":null,\"sovereign_locked\":null}";
   }
   json+="]}";
   return json;
}
bool ML_Http(const string method,const string url,const string payload,
             const string auth_header,const string extra_header,
             string &response,int &http_status)
{
   char data[],result[];
   string headers="Content-Type: application/json\r\n";
   if(auth_header!="") headers+=auth_header+"\r\n";
   if(extra_header!="") headers+=extra_header+"\r\n";
   int size=0;
   if(payload!="")
   {
      size=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8)-1;
      if(size<0) return false;
   }
   ResetLastError();
   string response_headers="";
   http_status=WebRequest(method,url,headers,InpHttpTimeoutMs,data,size,result,response_headers);
   if(http_status<200 || http_status>=300)
   {
      string body=CharArrayToString(result,0,-1,CP_UTF8);
      Print("MacroLync HTTP failure method=",method," status=",http_status,
            " terminal_error=",GetLastError()," body=",ML_SafeLogBody(body));
      return false;
   }
   response=CharArrayToString(result,0,-1,CP_UTF8);
   return true;
}
int ML_FindSymbolPoll(const string symbol)
{
   for(int i=0;i<ArraySize(symbol_polls);i++) if(symbol_polls[i].symbol==symbol) return i;
   return -1;
}
bool ML_MacroDue(const string symbol,const datetime now)
{
   int i=ML_FindSymbolPoll(symbol);
   if(i<0)
   {
      i=ArraySize(symbol_polls); ArrayResize(symbol_polls,i+1);
      symbol_polls[i].symbol=symbol; symbol_polls[i].last_attempt_gmt=0;
   }
   if(symbol_polls[i].last_attempt_gmt>0 && now-symbol_polls[i].last_attempt_gmt<60) return false;
   symbol_polls[i].last_attempt_gmt=now;
   return true;
}
string ML_JsonScalar(const string json,const string key)
{
   string needle="\""+key+"\"";
   int p=StringFind(json,needle);
   if(p<0) return "UNAVAILABLE";
   p=StringFind(json,":",p+StringLen(needle));
   if(p<0) return "UNAVAILABLE";
   p++;
   while(p<StringLen(json) && (StringGetCharacter(json,p)==' ' ||
      StringGetCharacter(json,p)=='\t')) p++;
   if(p>=StringLen(json)) return "UNAVAILABLE";
   if(StringGetCharacter(json,p)=='\"')
   {
      int e=StringFind(json,"\"",p+1);
      if(e<0) return "UNAVAILABLE";
      return StringSubstr(json,p+1,e-p-1);
   }
   int e=p;
   while(e<StringLen(json) && StringGetCharacter(json,e)!=',' &&
      StringGetCharacter(json,e)!='}' && StringGetCharacter(json,e)!=']') e++;
   string v=StringSubstr(json,p,e-p);
   StringTrimLeft(v); StringTrimRight(v);
   return v;
}
void ML_WriteObservation(const datetime stamp,const long magic,const string symbol,
                         const string bias,const string regime,const string lockout,
                         const string catalyst,const string snapshot,const int status,
                         const string freshness)
{
   int file=FileOpen(g_csv_name,FILE_READ|FILE_WRITE|FILE_CSV|FILE_ANSI|FILE_SHARE_READ,',');
   if(file==INVALID_HANDLE)
   {
      Print("MacroLync CSV open failed; error=",GetLastError());
      return;
   }
   if(FileSize(file)==0)
      FileWrite(file,"timestamp_utc","magic","symbol","macro_bias_score",
         "directional_regime","event_lockout","next_catalyst_utc",
         "snapshot_time","api_status","freshness_state");
   FileSeek(file,0,SEEK_END);
   FileWrite(file,TimeToString(stamp,TIME_DATE|TIME_SECONDS),IntegerToString(magic),
      symbol,bias,regime,lockout,catalyst,snapshot,IntegerToString(status),freshness);
   FileClose(file);
}
void ML_PollMacroForOpenSymbols()
{
   datetime now=TimeGMT();
   string base=InpMacroLyncBaseUrl;
   while(StringLen(base)>0 && StringSubstr(base,StringLen(base)-1)=="/")
      base=StringSubstr(base,0,StringLen(base)-1);
   string seen_symbols[];
   for(int i=0;i<ArraySize(rows);i++)
   {
      string symbols[];
      int count=StringSplit(rows[i].symbols,',',symbols);
      if(count<=0 || rows[i].symbols=="")
      {
         if(rows[i].positions>0)
            ML_WriteObservation(now,rows[i].magic,"","UNAVAILABLE","UNAVAILABLE",
               "UNAVAILABLE","UNAVAILABLE","UNAVAILABLE",0,"UNSUPPORTED_SYMBOL");
         continue;
      }
      for(int j=0;j<count;j++)
      {
         string symbol=symbols[j];
         if(symbol=="") continue;
         bool seen=false;
         for(int z=0;z<ArraySize(seen_symbols);z++)
            if(seen_symbols[z]==symbol) { seen=true; break; }
         if(seen) continue;
         int n=ArraySize(seen_symbols);
         ArrayResize(seen_symbols,n+1);
         seen_symbols[n]=symbol;
         if(!ML_MacroDue(symbol,now)) continue;

         string response="";
         int status=0;
         string url=base+"/api/v1/macro-context?symbol="+ML_UrlEncode(symbol);
         bool ok=ML_Http("GET",url,"","x-macro-key: "+InpMacroApiKey,"",response,status);
         string bias="UNAVAILABLE",regime="UNAVAILABLE",lockout="UNAVAILABLE";
         string catalyst="UNAVAILABLE",snapshot="UNAVAILABLE",freshness="UNAVAILABLE";
         if(ok)
         {
            bias=ML_JsonScalar(response,"macro_bias_score");
            regime=ML_JsonScalar(response,"directional_regime");
            lockout=ML_JsonScalar(response,"event_lockout");
            catalyst=ML_JsonScalar(response,"next_catalyst_utc");
            snapshot=ML_JsonScalar(response,"asOf");
            if(snapshot=="UNAVAILABLE") snapshot=ML_JsonScalar(response,"snapshot_time");
            freshness=ML_JsonScalar(response,"freshness");
            if(freshness=="UNAVAILABLE") freshness=ML_JsonScalar(response,"freshness_state");
            if(freshness=="UNAVAILABLE") freshness="UNVERIFIED";
         }
         else freshness="API_UNAVAILABLE";

         // One HTTP request per symbol; duplicate magic/symbol observations reuse its response.
         for(int r=0;r<ArraySize(rows);r++)
         {
            string row_symbols[];
            int row_count=StringSplit(rows[r].symbols,',',row_symbols);
            for(int q=0;q<row_count;q++)
               if(row_symbols[q]==symbol)
                  ML_WriteObservation(now,rows[r].magic,symbol,bias,regime,lockout,
                     catalyst,snapshot,status,freshness);
         }
      }
   }
}
string ML_LockKey()
{
   string identity=IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))+"|"+
      AccountInfoString(ACCOUNT_SERVER);
   uint hash=2166136261;
   for(int i=0;i<StringLen(identity);i++) hash=(hash^(uint)StringGetCharacter(identity,i))*16777619;
   return "ML_BRIDGE_"+IntegerToString((long)hash);
}
bool ML_AcquireLock()
{
   g_lock_name=ML_LockKey();
   if(!GlobalVariableCheck(g_lock_name)) GlobalVariableSet(g_lock_name,0.0);
   if(!GlobalVariableSetOnCondition(g_lock_name,1.0,0.0))
   {
      Print("MacroLync duplicate bridge refused: another instance owns account/server lock ",g_lock_name);
      return false;
   }
   g_lock_owned=true;
   return true;
}
void ML_ReleaseLock()
{
   if(g_lock_owned && GlobalVariableCheck(g_lock_name))
      GlobalVariableSetOnCondition(g_lock_name,0.0,1.0);
   g_lock_owned=false;
}
void ML_Poll()
{
   ML_ResetRows();
   ML_EnsureMagic(900260);
   ML_EnsureMagic(900240);
   ML_EnsureMagic(20261222);
   ML_CollectOpenPositions();
   ML_CollectClosedPositions();
   // Explicitly guard empty symbol sets; no empty-symbol macro request is sent.
   if(ArraySize(rows)==0) Print("MacroLync: no open positions or closed-position rows in selected history.");
   string response="";
   int status=0;
   string base=InpMacroLyncBaseUrl;
   while(StringLen(base)>0 && StringSubstr(base,StringLen(base)-1)=="/")
      base=StringSubstr(base,0,StringLen(base)-1);
   bool sent=ML_Http("POST",base+"/api/macrolync/telemetry",ML_BuildPayload(),
      "Authorization: Bearer "+InpMacroLyncBridgeToken,"",response,status);
   if(!sent) Print("MacroLync telemetry unavailable; OBSERVATIONAL_ONLY; no trading-state changes.");
   else
   {
      string status_response="";
      int status_code=0;
      string status_url=base+"/api/macrolync/status?account="+IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))+"&server="+ML_UrlEncode(AccountInfoString(ACCOUNT_SERVER));
      if(ML_Http("GET",status_url,"","Authorization: Bearer "+InpMacroLyncBridgeToken,"",status_response,status_code))
      {
         if(!ML_ApplyStatus(status_response)) Print("MacroLync status schema invalid; retaining observational defaults.");
      }
   }
   ML_PollMacroForOpenSymbols();
}
int OnInit()
{
   if(StringLen(InpMacroLyncBridgeToken)==0)
   {
      Print("MacroLync startup refused: bridge Bearer token is empty.");
      return INIT_FAILED;
   }
   if(StringLen(InpMacroApiKey)==0)
   {
      Print("MacroLync warning: macro API key empty; macro observations will log API failure.");
   }
   if(!ML_AcquireLock()) return INIT_FAILED;
   int cadence=(int)MathMax(60,InpPollSeconds);
   EventSetTimer(cadence);
   Print("MacroLync started in OBSERVATIONAL_ONLY mode; telemetry and read-only logging only.");
   Print("Floating P/L includes position profit and swap; MT5 does not expose entry commission/fees as live position properties.");
   return INIT_SUCCEEDED;
}
void OnDeinit(const int reason)
{
   EventKillTimer();
   ML_ReleaseLock();
}
void OnTimer()
{
   if(g_lock_owned) ML_Poll();
}
