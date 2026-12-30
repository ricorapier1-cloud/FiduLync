#ifndef MACROLYNC_CLIENT_MQH
#define MACROLYNC_CLIENT_MQH
// Network-free observational contract. This include never sends trade requests.
string ML_ReadScalar(string json,string key){
 string needle="\""+key+"\"";int p=StringFind(json,needle);if(p<0)return "";
 p=StringFind(json,":",p+StringLen(needle));if(p<0)return "";p++;
 while(p<StringLen(json)&&(StringGetCharacter(json,p)==' '||StringGetCharacter(json,p)=='\t'))p++;
 if(p>=StringLen(json))return "";
 if(StringGetCharacter(json,p)=='"'){
  int e=StringFind(json,"\"",p+1);if(e<0)return "";
  return StringSubstr(json,p+1,e-p-1);
 }
 int e=p;while(e<StringLen(json)&&StringGetCharacter(json,e)!=','&&StringGetCharacter(json,e)!='}'&&StringGetCharacter(json,e)!=']')e++;
 string out=StringSubstr(json,p,e-p);StringTrimLeft(out);StringTrimRight(out);return out;
}
bool ML_IsNull(string value){return value==""||value=="null";}
bool ML_ApplyStatus(string json){
 if(ML_ReadScalar(json,"schema_version")!="1.0")return false;
 // The only terminal global written by the client is a diagnostic heartbeat.
 GlobalVariableSet("ML_STATUS_TS",(double)TimeGMT());
 return true;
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
 string normalized=direction;StringToUpper(normalized);
 decision.bias=0;decision.risk_mult=1.0;decision.pause_entries=false;
 if((normalized!="BUY"&&normalized!="SELL")||!MathIsValidNumber(requested_risk_pct)||requested_risk_pct<=0.0){
  decision.verdict=ML_SIDECAR_ABSTAIN;
  decision.risk_ceiling_pct=0.0;
  decision.reason_code="INVALID_PROPOSAL";
  return true;
 }
 decision.verdict=ML_SIDECAR_APPROVE;
 decision.risk_ceiling_pct=requested_risk_pct;
 decision.reason_code="OBSERVATIONAL_ONLY_NO_APP_RESTRICTION";
 return true;
}
#endif
