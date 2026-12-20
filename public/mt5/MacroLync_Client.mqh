#ifndef MACROLYNC_CLIENT_MQH
#define MACROLYNC_CLIENT_MQH
// Network-free reader for values published by MacroLync_Bridge_V1_0.mq5.
// Trading EAs call ML_GetGovernanceRule() locally; this include never performs HTTP.
string ML_SafeKey(string value){string out="";for(int i=0;i<StringLen(value);i++){ushort c=StringGetCharacter(value,i);if((c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122))out+=CharToString((uchar)c);else out+="_";}return out;}
string ML_ReadScalar(string json,string key){string needle="\""+key+"\"";int p=StringFind(json,needle);if(p<0)return "";p=StringFind(json,":",p+StringLen(needle));if(p<0)return "";p++;while(p<StringLen(json)&&(StringGetCharacter(json,p)==' '||StringGetCharacter(json,p)=='\t'))p++;if(p>=StringLen(json))return "";if(StringGetCharacter(json,p)=='\"'){int e=StringFind(json,"\"",p+1);if(e<0)return "";return StringSubstr(json,p+1,e-p-1);}int e=p;while(e<StringLen(json)&&StringGetCharacter(json,e)!=','&&StringGetCharacter(json,e)!='}'&&StringGetCharacter(json,e)!=']')e++;string out=StringSubstr(json,p,e-p);StringTrimLeft(out);StringTrimRight(out);return out;}
bool ML_IsNull(string v){return v==""||v=="null";}
void ML_SetRule(string suffix,int bias,double risk,bool pause){GlobalVariableSet("ML_B_"+suffix,bias);GlobalVariableSet("ML_R_"+suffix,MathMax(0.0,MathMin(1.0,risk)));GlobalVariableSet("ML_P_"+suffix,pause?1.0:0.0);}
bool ML_ApplyStatus(string json){
 if(ML_ReadScalar(json,"schema_version")!="1.0")return false;
 int gp=StringFind(json,"\"global\"");if(gp<0)return false;
 string global=StringSubstr(json,gp,StringFind(json,"}",gp)-gp+1);
 int bias=(int)StringToInteger(ML_ReadScalar(global,"bias"));double risk=StringToDouble(ML_ReadScalar(global,"risk_mult"));bool pause=ML_ReadScalar(global,"pause_entries")=="true";
 ML_SetRule("G",bias,risk,pause);GlobalVariableSet("ML_STATUS_TS",TimeLocal());
 int op=StringFind(json,"\"overrides\"");if(op<0)return true;int p=StringFind(json,"[",op)+1;
 while(p>0&&p<StringLen(json)){while(p<StringLen(json)&&(StringGetCharacter(json,p)==' '||StringGetCharacter(json,p)==','))p++;if(p>=StringLen(json)||StringGetCharacter(json,p)==']')break;if(StringGetCharacter(json,p)!='{')return false;int e=StringFind(json,"}",p);if(e<0)return false;string item=StringSubstr(json,p,e-p+1);string m=ML_ReadScalar(item,"magic"),s=ML_ReadScalar(item,"symbol");int b=(int)StringToInteger(ML_ReadScalar(item,"bias"));double r=StringToDouble(ML_ReadScalar(item,"risk_mult"));bool q=ML_ReadScalar(item,"pause_entries")=="true";string ms=ML_IsNull(m)?"":m;string ss=ML_IsNull(s)?"":ML_SafeKey(s);if(ms!=""&&ss!="")ML_SetRule("M"+ms+"_"+ss,b,r,q);else if(ms!="")ML_SetRule("M"+ms,b,r,q);else if(ss!="")ML_SetRule("S"+ss,b,r,q);p=e+1;}
 return true;
}
// V1.0 observational mode: the app never imposes entry or risk restrictions.
bool ML_GetGovernanceRule(long magic,string symbol,int &bias,double &risk_mult,bool &pause_entries){
 bias=0;
 risk_mult=1.0;
 pause_entries=false;
 return true;
}

enum ENUM_MACROLYNC_SIDECAR_VERDICT{ML_SIDECAR_APPROVE=0,ML_SIDECAR_REDUCE=1,ML_SIDECAR_REJECT=2,ML_SIDECAR_ABSTAIN=3};
struct MacroLyncSidecarDecision{ENUM_MACROLYNC_SIDECAR_VERDICT verdict;double risk_ceiling_pct;int bias;double risk_mult;bool pause_entries;string reason_code;};
bool ML_EvaluateProposal(long magic,string symbol,string direction,double requested_risk_pct,MacroLyncSidecarDecision &decision){
 decision.verdict=ML_SIDECAR_APPROVE;
 decision.risk_ceiling_pct=requested_risk_pct;
 decision.bias=0;
 decision.risk_mult=1.0;
 decision.pause_entries=false;
 decision.reason_code="OBSERVATIONAL_ONLY_NO_APP_RESTRICTION";
 return true;
}

#endif
