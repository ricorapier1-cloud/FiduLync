#ifndef MACROLYNC_CLIENT_MQH
#define MACROLYNC_CLIENT_MQH
// OBSERVATIONAL_ONLY. No HTTP, trade, entry, risk, exit or kill-switch control.
// One account per terminal: MT5 terminal global variables are shared by terminal.
string ML_ReadValueAt(string json,int p){
 while(p<StringLen(json)){
  ushort c=(ushort)StringGetCharacter(json,p);
  if(c==' '||c=='\t'||c=='\r'||c=='\n')p++;else break;
 }
 if(p>=StringLen(json))return "";
 if(StringGetCharacter(json,p)=='"'){
  int e=StringFind(json,"\"",p+1);if(e<0)return "";
  return StringSubstr(json,p+1,e-p-1);
 }
 int e=p;while(e<StringLen(json)&&StringGetCharacter(json,e)!=','&&StringGetCharacter(json,e)!='}'&&StringGetCharacter(json,e)!=']')e++;
 string out=StringSubstr(json,p,e-p);StringTrimLeft(out);StringTrimRight(out);return out;
}
string ML_ReadScalar(string json,string key){
 string needle="\""+key+"\"";int p=StringFind(json,needle);if(p<0)return "";
 p=StringFind(json,":",p+StringLen(needle));if(p<0)return "";
 return ML_ReadValueAt(json,p+1);
}
string ML_ReadTopLevelScalar(string json,string key){
 int depth=0;bool quoted=false;bool escaped=false;
 for(int i=0;i<StringLen(json);i++){
  ushort c=(ushort)StringGetCharacter(json,i);
  if(quoted){
   if(escaped){escaped=false;continue;}
   if(c=='\\'){escaped=true;continue;}
   if(c=='"')quoted=false;
   continue;
  }
  if(c=='"'){
   if(depth==1){
    int e=StringFind(json,"\"",i+1);if(e<0)return "";
    string found=StringSubstr(json,i+1,e-i-1);int p=e+1;
    while(p<StringLen(json)){
     ushort w=(ushort)StringGetCharacter(json,p);
     if(w==' '||w=='\t'||w=='\r'||w=='\n')p++;else break;
    }
    if(found==key&&p<StringLen(json)&&StringGetCharacter(json,p)==':')return ML_ReadValueAt(json,p+1);
    i=e;
   }else quoted=true;
   continue;
  }
  if(c=='{'||c=='[')depth++;
  else if(c=='}'||c==']')depth--;
 }
 return "";
}
bool ML_IsStatusFresh(int max_age_seconds){
 if(max_age_seconds<0)return false;
 if(!GlobalVariableCheck("ML_STATUS_OK")||GlobalVariableGet("ML_STATUS_OK")!=1.0)return false;
 if(!GlobalVariableCheck("ML_STATUS_TS_GMT"))return false;
 double stamp=GlobalVariableGet("ML_STATUS_TS_GMT");double now=(double)TimeGMT();
 if(stamp<=0.0||stamp>now)return false;
 return (now-stamp)<=(double)max_age_seconds;
}
bool ML_ApplyStatus(string json){
 if(ML_ReadTopLevelScalar(json,"schema_version")!="1.0"){
  GlobalVariableSet("ML_STATUS_OK",0.0);return false;
 }
 double now=(double)TimeGMT();
 GlobalVariableSet("ML_STATUS_TS_GMT",now);
 GlobalVariableSet("ML_STATUS_LAST_HTTP_OK_GMT",now);
 GlobalVariableSet("ML_STATUS_OK",1.0);return true;
}
bool ML_GetGovernanceRule(long magic,string symbol,int &bias,double &risk_mult,bool &pause_entries){
 bias=0;risk_mult=1.0;pause_entries=false;return true;
}
enum ENUM_MACROLYNC_SIDECAR_VERDICT{
 ML_SIDECAR_APPROVE=0,ML_SIDECAR_REDUCE=1,ML_SIDECAR_REJECT=2,ML_SIDECAR_ABSTAIN=3
};
struct MacroLyncSidecarDecision{
 ENUM_MACROLYNC_SIDECAR_VERDICT verdict;
 double risk_ceiling_pct;
 int bias;
 double risk_mult;
 bool pause_entries;
 string reason_code;
};
bool ML_EvaluateProposal(long magic,string symbol,string direction,double requested_risk_pct,MacroLyncSidecarDecision &decision){
 string normalizedDirection=direction;string normalizedSymbol=symbol;
 StringTrimLeft(normalizedDirection);StringTrimRight(normalizedDirection);StringToUpper(normalizedDirection);
 StringTrimLeft(normalizedSymbol);StringTrimRight(normalizedSymbol);
 decision.bias=0;decision.risk_mult=1.0;decision.pause_entries=false;
 if((normalizedDirection!="BUY"&&normalizedDirection!="SELL")||normalizedSymbol==""||
    !MathIsValidNumber(requested_risk_pct)||requested_risk_pct<=0.0||requested_risk_pct>5.0){
  decision.verdict=ML_SIDECAR_ABSTAIN;decision.risk_ceiling_pct=0.0;
  decision.reason_code="INVALID_PROPOSAL";return false;
 }
 decision.verdict=ML_SIDECAR_APPROVE;decision.risk_ceiling_pct=requested_risk_pct;
 decision.reason_code="OBSERVATIONAL_ONLY_NO_APP_RESTRICTION";return true;
}
#endif
