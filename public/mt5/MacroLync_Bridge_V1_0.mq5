#property strict
#property version "1.10"
#property description "MacroLync observational MT5 sidecar. Telemetry and macro research only."
#include <MacroLync_Client.mqh>

input string InpMacroLyncBaseUrl="https://fidulync.vercel.app";
input string InpMacroLyncBridgeToken="";
input string InpMacroLyncMacroKey="";
input int InpPollSeconds=60;
input int InpHttpTimeoutMs=5000;
input string InpWatchlistSymbols="EURUSD,USDJPY";
input string InpWatchlistMagics="900260,900240,20261222";
input string InpObservationCsv="MacroLync_Observations.csv";
string g_bridgeToken="";
string g_macroKey="";

struct ML_EA_ROW {
 long magic;
 string symbols;
 int positions;
 double lots;
 double floating;
 int closed7d;
 double realized7d;
 int lossStreak;
};
struct ML_CLOSED_POSITION {
 long position_id;
 long magic;
 string symbol;
 double entry_volume;
 double exit_volume;
 double net;
 datetime closed_at;
};
ML_EA_ROW rows[];
ML_CLOSED_POSITION closedPositions[];
string macroSymbols[];
string macroWatchlistSymbols[];
datetime macroLastPoll[];
string g_lockName="";
double g_lockHeartbeat=0.0;
bool g_lockHeld=false;

string ML_Trim(string value){StringTrimLeft(value);StringTrimRight(value);return value;}
bool ML_ContainsCsvToken(string csv,string token){return StringFind(","+csv+",",","+token+",")>=0;}
bool ML_RowHasMacroSymbol(string csv,string macroSymbol){string parts[];int n=StringSplit(csv,',',parts);for(int i=0;i<n;i++)if(ML_NormalizeSymbol(parts[i])==macroSymbol)return true;return false;}
string ML_NormalizeSymbol(string value){string symbol=ML_Trim(value);StringToUpper(symbol);for(int i=0;i<ArraySize(macroWatchlistSymbols);i++){string base=macroWatchlistSymbols[i];if(StringLen(symbol)>=StringLen(base)&&StringSubstr(symbol,0,StringLen(base))==base)return base;}return symbol;}
string ML_CsvEscape(string value){StringReplace(value,"\r"," ");StringReplace(value,"\n"," ");StringReplace(value,"\"","\"\"");return "\""+value+"\"";}
string ML_SanitizeBody(string value){StringReplace(value,"\r"," ");StringReplace(value,"\n"," ");if(g_bridgeToken!="")StringReplace(value,g_bridgeToken,"[REDACTED]");if(g_macroKey!="")StringReplace(value,g_macroKey,"[REDACTED]");if(StringLen(value)>240)value=StringSubstr(value,0,240)+"...";return value;}
string ML_UrlEncode(string value){StringReplace(value,"%","%25");StringReplace(value," ","%20");StringReplace(value,"/","%2F");StringReplace(value,"#","%23");StringReplace(value,"&","%26");StringReplace(value,"?","%3F");StringReplace(value,"=","%3D");StringReplace(value,"+","%2B");StringReplace(value,",","%2C");StringReplace(value,":","%3A");StringReplace(value,";","%3B");return value;}
string ML_JsonEscape(string value){
 StringReplace(value,"\\","\\\\");
 StringReplace(value,"\"","\\\"");
 StringReplace(value,"\r","\\r");
 StringReplace(value,"\n","\\n");
 return value;
}
long ML_ServerHash(string value){
 long hash=5381;
 for(int i=0;i<StringLen(value);i++)hash=(hash*33+(long)StringGetCharacter(value,i))%2147483647;
 return hash;
}
int ML_FindMagic(long magic){
 for(int i=0;i<ArraySize(rows);i++)if(rows[i].magic==magic)return i;
 return -1;
}
int ML_EnsureMagic(long magic){
 int i=ML_FindMagic(magic);if(i>=0)return i;
 i=ArraySize(rows);ArrayResize(rows,i+1);
 rows[i].magic=magic;rows[i].symbols="";rows[i].positions=0;rows[i].lots=0;
 rows[i].floating=0;rows[i].closed7d=0;rows[i].realized7d=0;rows[i].lossStreak=0;
 return i;
}
void ML_AddSymbol(int i,string symbol){
 if(symbol=="")return;
 if(ML_ContainsCsvToken(rows[i].symbols,symbol))return;
 if(rows[i].symbols!="")rows[i].symbols+=",";
 rows[i].symbols+=symbol;
}
// Rebuild from currently open watchlist positions, retaining each surviving symbol's poll timestamp.
void ML_RebuildMacroSymbols(){
 string previousSymbols[];datetime previousPolls[];
 ArrayResize(previousSymbols,ArraySize(macroSymbols));
 ArrayResize(previousPolls,ArraySize(macroLastPoll));
 for(int i=0;i<ArraySize(macroSymbols);i++){previousSymbols[i]=macroSymbols[i];previousPolls[i]=macroLastPoll[i];}
 string activeSymbols[];datetime activePolls[];
 for(int r=0;r<ArraySize(rows);r++){
  if(rows[r].positions<=0||rows[r].symbols=="")continue;
  string parts[];int count=StringSplit(rows[r].symbols,',',parts);
  for(int p=0;p<count;p++){
   string symbol=ML_NormalizeSymbol(parts[p]);
   bool watchlistMatch=false;
   for(int w=0;w<ArraySize(macroWatchlistSymbols);w++)
    if(macroWatchlistSymbols[w]==symbol){watchlistMatch=true;break;}
   if(symbol==""||!watchlistMatch)continue;
   bool exists=false;
   for(int a=0;a<ArraySize(activeSymbols);a++)if(activeSymbols[a]==symbol){exists=true;break;}
   if(exists)continue;
   int n=ArraySize(activeSymbols);ArrayResize(activeSymbols,n+1);ArrayResize(activePolls,n+1);
   activeSymbols[n]=symbol;activePolls[n]=0;
   for(int old=0;old<ArraySize(previousSymbols);old++)
    if(previousSymbols[old]==symbol){activePolls[n]=previousPolls[old];break;}
  }
 }
 ArrayResize(macroSymbols,ArraySize(activeSymbols));
 ArrayResize(macroLastPoll,ArraySize(activePolls));
 for(int i=0;i<ArraySize(activeSymbols);i++){macroSymbols[i]=activeSymbols[i];macroLastPoll[i]=activePolls[i];}
}
void ML_AddWatchlists(){
 string parts[];
 int n=StringSplit(InpWatchlistMagics,',',parts);
 for(int i=0;i<n;i++){string value=ML_Trim(parts[i]);if(value!="")ML_EnsureMagic((long)StringToInteger(value));}
 n=StringSplit(InpWatchlistSymbols,',',parts);
 for(int j=0;j<n;j++){
  string symbol=ML_NormalizeSymbol(parts[j]);
  if(symbol=="")continue;
  bool exists=false;
  for(int k=0;k<ArraySize(macroWatchlistSymbols);k++)if(macroWatchlistSymbols[k]==symbol)exists=true;
  if(!exists){int count=ArraySize(macroWatchlistSymbols);ArrayResize(macroWatchlistSymbols,count+1);macroWatchlistSymbols[count]=symbol;}
 }
}
bool ML_IsWatchlistSymbol(string symbol){
 if(ArraySize(macroWatchlistSymbols)==0)return true;
 for(int i=0;i<ArraySize(macroWatchlistSymbols);i++)if(macroWatchlistSymbols[i]==symbol)return true;
 return false;
}
void ML_CollectOpenPositions(){
 ArrayResize(rows,0);
 ML_AddWatchlists();
 for(int p=0;p<PositionsTotal();p++){
  ulong ticket=PositionGetTicket(p);if(ticket==0)continue;
  long magic=PositionGetInteger(POSITION_MAGIC);
  string symbol=PositionGetString(POSITION_SYMBOL);
  int i=ML_EnsureMagic(magic);
  rows[i].positions++;
  rows[i].lots+=PositionGetDouble(POSITION_VOLUME);
  rows[i].floating+=PositionGetDouble(POSITION_PROFIT)+PositionGetDouble(POSITION_SWAP);
  ML_AddSymbol(i,symbol);
 }
 ML_RebuildMacroSymbols();
}
int ML_FindClosedPosition(long positionId,long magic){
 for(int i=0;i<ArraySize(closedPositions);i++)
  if(closedPositions[i].position_id==positionId&&closedPositions[i].magic==magic)return i;
 return -1;
}
int ML_EnsureClosedPosition(long positionId,long magic,string symbol){
 int i=ML_FindClosedPosition(positionId,magic);if(i>=0)return i;
 i=ArraySize(closedPositions);ArrayResize(closedPositions,i+1);
 closedPositions[i].position_id=positionId;closedPositions[i].magic=magic;
 closedPositions[i].symbol=symbol;closedPositions[i].entry_volume=0;
 closedPositions[i].exit_volume=0;closedPositions[i].net=0;closedPositions[i].closed_at=0;
 return i;
}
void ML_SortClosedPositionsNewestFirst(){
 for(int i=0;i<ArraySize(closedPositions);i++){
  int best=i;
  for(int j=i+1;j<ArraySize(closedPositions);j++)
   if(closedPositions[j].closed_at>closedPositions[best].closed_at)best=j;
  if(best!=i){ML_CLOSED_POSITION tmp=closedPositions[i];closedPositions[i]=closedPositions[best];closedPositions[best]=tmp;}
 }
}
// History is bounded to 90 days. DEAL_ENTRY_INOUT is excluded because reversal volume cannot be split reliably.
void ML_CollectClosedDeals(){
 ArrayResize(closedPositions,0);
 datetime historyEnd=TimeCurrent();
 if(!HistorySelect(historyEnd-90*86400,historyEnd))return;
 int total=HistoryDealsTotal();
 for(int d=0;d<total;d++){
  ulong ticket=HistoryDealGetTicket(d);if(ticket==0)continue;
  long entry=HistoryDealGetInteger(ticket,DEAL_ENTRY);
  if(entry!=DEAL_ENTRY_IN&&entry!=DEAL_ENTRY_OUT&&entry!=DEAL_ENTRY_OUT_BY)continue;
  long positionId=HistoryDealGetInteger(ticket,DEAL_POSITION_ID);
  if(positionId<=0)continue;
  long magic=HistoryDealGetInteger(ticket,DEAL_MAGIC);
  string symbol=HistoryDealGetString(ticket,DEAL_SYMBOL);
  int i=ML_EnsureClosedPosition(positionId,magic,symbol);
  double volume=HistoryDealGetDouble(ticket,DEAL_VOLUME);
  if(entry==DEAL_ENTRY_IN)closedPositions[i].entry_volume+=volume;
  else{
   closedPositions[i].exit_volume+=volume;
   datetime dealTime=(datetime)HistoryDealGetInteger(ticket,DEAL_TIME);
   if(dealTime>closedPositions[i].closed_at)closedPositions[i].closed_at=dealTime;
  }
  closedPositions[i].net+=HistoryDealGetDouble(ticket,DEAL_PROFIT)
   +HistoryDealGetDouble(ticket,DEAL_COMMISSION)+HistoryDealGetDouble(ticket,DEAL_SWAP)
   +HistoryDealGetDouble(ticket,DEAL_FEE);
 }
 ML_SortClosedPositionsNewestFirst();
 bool streakOpen[];ArrayResize(streakOpen,ArraySize(rows));
 for(int r=0;r<ArraySize(rows);r++)streakOpen[r]=true;
 datetime sevenDaysAgo=TimeCurrent()-7*86400;
 for(int p=0;p<ArraySize(closedPositions);p++){
  ML_CLOSED_POSITION cp=closedPositions[p];
  if(cp.entry_volume<=0||cp.exit_volume+0.00000001<cp.entry_volume||cp.closed_at<=0)continue;
  int row=ML_EnsureMagic(cp.magic);
  if(cp.closed_at>=sevenDaysAgo){
   rows[row].closed7d++;
   rows[row].realized7d+=cp.net;
  }
  if(row>=ArraySize(streakOpen)){ArrayResize(streakOpen,ArraySize(rows));streakOpen[row]=true;}
  if(streakOpen[row]){
   if(cp.net<0)rows[row].lossStreak++;
   else streakOpen[row]=false;
  }
 }
}
string ML_BuildPayload(){
 long ts=(long)TimeGMT();
 string json="{\"schema_version\":\"1.0\",\"ts\":"+IntegerToString(ts)
  +",\"account\":"+IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))
  +",\"server\":\""+ML_JsonEscape(AccountInfoString(ACCOUNT_SERVER))
  +"\",\"currency\":\""+AccountInfoString(ACCOUNT_CURRENCY)
  +"\",\"balance\":"+DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE),2)
  +",\"equity\":"+DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY),2)
  +",\"margin\":"+DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN),2)
  +",\"free_margin\":"+DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE),2)
  +",\"total_open_positions\":"+IntegerToString(PositionsTotal())
  +",\"total_floating_net\":"+DoubleToString(AccountInfoDouble(ACCOUNT_PROFIT),2)+",\"eas\":[";
 for(int i=0;i<ArraySize(rows);i++){
  if(i>0)json+=",";
  json+="{\"magic\":"+IntegerToString(rows[i].magic)+",\"symbols\":[";
  string parts[];int n=0;if(rows[i].symbols!="")n=StringSplit(rows[i].symbols,',',parts);
  for(int j=0;j<n;j++){if(j>0)json+=",";json+="\""+ML_JsonEscape(parts[j])+"\"";}
  json+="],\"open_positions\":"+IntegerToString(rows[i].positions)
   +",\"open_lots\":"+DoubleToString(rows[i].lots,4)
   +",\"floating_net\":"+DoubleToString(rows[i].floating,2)
   +",\"closed_deals_7d\":"+IntegerToString(rows[i].closed7d)
   +",\"realized_net_7d\":"+DoubleToString(rows[i].realized7d,2)
   +",\"loss_streak\":"+IntegerToString(rows[i].lossStreak)
   +",\"cooldown_until\":null,\"sovereign_locked\":null}";
 }
 return json+"]}";
}
int ML_Http(string method,string url,string payload,string extraHeaders,string &response){
 char data[],result[];string headers="Content-Type: application/json\r\n"+extraHeaders;
 int size=0;
 if(payload!=""){size=StringToCharArray(payload,data,0,WHOLE_ARRAY,CP_UTF8)-1;if(size<0)return -1;}
 ResetLastError();string responseHeaders;
 int code=WebRequest(method,url,headers,InpHttpTimeoutMs,data,size,result,responseHeaders);
 response=CharArrayToString(result,0,-1,CP_UTF8);
 if(code<0)Print("MacroLync HTTP failure; method=",method," status=",code," terminal_error=",GetLastError()," body=",ML_SanitizeBody(response));
 return code;
}
bool ML_AcquireLease(){
 g_lockName="ML_BRIDGE_"+IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))+"_"+IntegerToString(ML_ServerHash(AccountInfoString(ACCOUNT_SERVER)));
 if(!GlobalVariableCheck(g_lockName))GlobalVariableSet(g_lockName,0.0);
 double previous=GlobalVariableGet(g_lockName);
 double now=(double)TimeGMT();
 if(previous!=0.0&&now-previous<=180.0)return false;
 if(!GlobalVariableSetOnCondition(g_lockName,now,previous))return false;
 g_lockHeartbeat=now;g_lockHeld=true;return true;
}
bool ML_RenewLease(){
 if(!g_lockHeld)return false;
 double now=(double)TimeGMT();
 if(!GlobalVariableSetOnCondition(g_lockName,now,g_lockHeartbeat)){g_lockHeld=false;return false;}
 g_lockHeartbeat=now;return true;
}
void ML_ReleaseLease(){
 if(g_lockHeld)GlobalVariableSetOnCondition(g_lockName,0.0,g_lockHeartbeat);
 g_lockHeld=false;
}
string ML_IsoUtc(datetime value){
 string out=TimeToString(value,TIME_DATE|TIME_SECONDS);
 StringReplace(out,".","-");StringReplace(out," ","T");return out+"Z";
}
datetime ML_ParseIsoUtc(string value){
 if(value==""||value=="null")return 0;
 StringReplace(value,"T"," ");StringReplace(value,"Z","");
 StringReplace(value,"-",".");
 if(StringLen(value)>19)value=StringSubstr(value,0,19);
 return StringToTime(value);
}
bool ML_IsMacroDue(int index){
 datetime now=TimeGMT();
 if(index<0||index>=ArraySize(macroLastPoll))return false;
 return macroLastPoll[index]==0||now-macroLastPoll[index]>=55;
}
void ML_WriteObservation(long magic,string symbol,string bias,string regime,string lockout,string catalyst,
 string generated,string expires,string provenance,int status,string freshness){
 int file=FileOpen(InpObservationCsv,FILE_READ|FILE_WRITE|FILE_CSV|FILE_ANSI|FILE_SHARE_READ|FILE_SHARE_WRITE,',');
 if(file==INVALID_HANDLE){Print("MacroLync observation CSV unavailable; error=",GetLastError());return;}
 if(FileSize(file)==0)FileWrite(file,"timestamp_utc","magic","symbol","macro_bias_score","directional_regime",
  "event_lockout","next_catalyst_utc","generated_at_utc","expires_at","provenance_as_of_utc","http_status","freshness");
 FileSeek(file,0,SEEK_END);
 FileWrite(file,ML_CsvEscape(ML_IsoUtc(TimeGMT())),ML_CsvEscape(IntegerToString(magic)),ML_CsvEscape(symbol),ML_CsvEscape(bias),ML_CsvEscape(regime),ML_CsvEscape(lockout),ML_CsvEscape(catalyst),ML_CsvEscape(generated),ML_CsvEscape(expires),ML_CsvEscape(provenance),ML_CsvEscape(IntegerToString(status)),ML_CsvEscape(freshness));
 FileClose(file);
}
void ML_PollMacroSymbol(int index){
 if(!ML_IsMacroDue(index))return;
 macroLastPoll[index]=TimeGMT();
 string base=InpMacroLyncBaseUrl;
 while(StringLen(base)>0&&StringSubstr(base,StringLen(base)-1)=="/")base=StringSubstr(base,0,StringLen(base)-1);
 string response="";
 string url=base+"/api/v1/macro-context?symbol="+ML_UrlEncode(macroSymbols[index]);
 int code=ML_Http("GET",url,"","x-macro-key: "+g_macroKey+"\r\n",response);
 string bias=ML_ReadScalar(response,"macro_bias_score");
 string regime=ML_ReadScalar(response,"directional_regime");
 string lockout=ML_ReadScalar(response,"event_lockout");
 string catalyst=ML_ReadScalar(response,"next_catalyst_utc");
 string generated=ML_ReadScalar(response,"generated_at_utc");
 string expires=ML_ReadScalar(response,"expires_at");
 string provenance=ML_ReadScalar(response,"as_of_utc");
 string freshness="UNAVAILABLE";
 string nowUtc=ML_IsoUtc(TimeGMT());
 StringReplace(nowUtc,"Z",".000Z");
 if(StringLen(expires)==20)StringReplace(expires,"Z",".000Z");
 if(code>=200&&code<300&&StringLen(expires)>=20)freshness=(StringCompare(expires,nowUtc,true)>0?"FRESH":"STALE");
 if(code<200||code>=300)Print("MacroLync macro observation unavailable; method=GET symbol=",macroSymbols[index]," status=",code," terminal_error=",GetLastError()," body=",ML_SanitizeBody(response));
 for(int r=0;r<ArraySize(rows);r++){
  if(rows[r].positions<=0||!ML_RowHasMacroSymbol(rows[r].symbols,macroSymbols[index]))continue;
  string originalSymbols[];int originalCount=StringSplit(rows[r].symbols,',',originalSymbols);
  for(int k=0;k<originalCount;k++)if(ML_NormalizeSymbol(originalSymbols[k])==macroSymbols[index])
   ML_WriteObservation(rows[r].magic,originalSymbols[k],bias,regime,lockout,catalyst,generated,expires,provenance,code,freshness);
 }
}
void ML_Poll(){
 if(!ML_RenewLease()){Print("MacroLync bridge lease lost; stopping this instance.");EventKillTimer();return;}
 ML_CollectOpenPositions();
 ML_CollectClosedDeals();
 string base=InpMacroLyncBaseUrl;
 while(StringLen(base)>0&&StringSubstr(base,StringLen(base)-1)=="/")base=StringSubstr(base,0,StringLen(base)-1);
 string response="";
 int code=ML_Http("POST",base+"/api/macrolync/telemetry",ML_BuildPayload(),
  "Authorization: Bearer "+g_bridgeToken+"\r\n",response);
 if(code<200||code>=300)Print("MacroLync telemetry unavailable; method=POST status=",code," terminal_error=",GetLastError()," body=",ML_SanitizeBody(response));
 else{
  string statusUrl=base+"/api/macrolync/status?account="+IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN))
   +"&server="+ML_UrlEncode(AccountInfoString(ACCOUNT_SERVER));
  string statusResponse="";
  int statusCode=ML_Http("GET",statusUrl,"","Authorization: Bearer "+g_bridgeToken+"\r\n",statusResponse);
  if(statusCode>=200&&statusCode<300&&!ML_ApplyStatus(statusResponse))
   Print("MacroLync status schema unavailable; observation continues.");
  else if(statusCode<200||statusCode>=300)
   Print("MacroLync status unavailable; method=GET status=",statusCode," terminal_error=",GetLastError()," body=",ML_SanitizeBody(statusResponse));
 }
 if(g_macroKey!="")for(int s=0;s<ArraySize(macroSymbols);s++){if(s>0&&!ML_RenewLease())return;ML_PollMacroSymbol(s);}
}
int OnInit(){
 string bridgeToken=ML_Trim(InpMacroLyncBridgeToken);
 string macroKey=ML_Trim(InpMacroLyncMacroKey);
 if(bridgeToken==""){Print("BRIDGE_TOKEN_MISSING; bridge will not start.");return INIT_FAILED;}
 if(macroKey=="")Print("MACRO_KEY_MISSING; macro polling disabled; telemetry continues.");
 g_bridgeToken=bridgeToken;g_macroKey=macroKey;
 if(InpHttpTimeoutMs<1000||InpPollSeconds<60){Print("MacroLync poll interval is clamped to at least 60 seconds.");}
 if(!ML_AcquireLease()){Print("A MacroLync bridge is already active for this account and server.");return INIT_FAILED;}
 EventSetTimer((int)MathMax(60,InpPollSeconds));
 ML_Poll();
 return INIT_SUCCEEDED;
}
void OnDeinit(const int reason){EventKillTimer();ML_ReleaseLease();}
void OnTimer(){ML_Poll();}
