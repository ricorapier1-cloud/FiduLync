#ifndef MACROLYNC_CLIENT_MQH
#define MACROLYNC_CLIENT_MQH

// MACROLYNC OBSERVATIONAL_ONLY SHADOW MODE.
// No HTTP, orders, entry restrictions, risk multiplication, exit control, or kill switch.
// Only ML_STATUS_TS_GMT, ML_STATUS_LAST_HTTP_OK_GMT and ML_STATUS_OK are written.

enum ENUM_MACROLYNC_SIDECAR_VERDICT
{
   ML_SIDECAR_APPROVE=0,
   ML_SIDECAR_REDUCE=1,
   ML_SIDECAR_REJECT=2,
   ML_SIDECAR_ABSTAIN=3
};
struct MacroLyncSidecarDecision
{
   ENUM_MACROLYNC_SIDECAR_VERDICT verdict;
   double risk_ceiling_pct;
   int bias;
   double risk_mult;
   bool pause_entries;
   string reason_code;
};

bool ML_IsStatusFresh(const int max_age_seconds)
{
   if(max_age_seconds<=0) return false;
   if(!GlobalVariableCheck("ML_STATUS_OK") || GlobalVariableGet("ML_STATUS_OK")!=1.0) return false;
   if(!GlobalVariableCheck("ML_STATUS_TS_GMT")) return false;
   datetime stamp=(datetime)GlobalVariableGet("ML_STATUS_TS_GMT");
   datetime now=TimeGMT();
   if(stamp<=0 || now<stamp) return false;
   return ((long)now-(long)stamp)<=max_age_seconds;
}

bool ML_ApplyStatus(const string json)
{
   string s=json;
   StringTrimLeft(s);
   StringTrimRight(s);
   bool valid=(StringLen(s)>=2 && StringGetCharacter(s,0)=='{');
   int p=1;
   if(valid)
   {
      while(p<StringLen(s) && (StringGetCharacter(s,p)==' ' ||
            StringGetCharacter(s,p)=='\t' || StringGetCharacter(s,p)=='\r' ||
            StringGetCharacter(s,p)=='\n')) p++;
      valid=(p<StringLen(s) && StringGetCharacter(s,p)=='"');
   }
   if(valid)
   {
      p++;
      int key_end=StringFind(s,"\"",p);
      valid=(key_end>=0 && StringSubstr(s,p,key_end-p)=="schema_version");
      if(valid)
      {
         p=key_end+1;
         while(p<StringLen(s) && (StringGetCharacter(s,p)==' ' ||
               StringGetCharacter(s,p)=='\t' || StringGetCharacter(s,p)=='\r' ||
               StringGetCharacter(s,p)=='\n')) p++;
         valid=(p<StringLen(s) && StringGetCharacter(s,p)==':');
      }
      if(valid)
      {
         p++;
         while(p<StringLen(s) && (StringGetCharacter(s,p)==' ' ||
               StringGetCharacter(s,p)=='\t' || StringGetCharacter(s,p)=='\r' ||
               StringGetCharacter(s,p)=='\n')) p++;
         valid=(p<StringLen(s) && StringGetCharacter(s,p)=='"');
      }
      if(valid)
      {
         p++;
         int value_end=StringFind(s,"\"",p);
         valid=(value_end>=0 && StringSubstr(s,p,value_end-p)=="1.0");
      }
   }
   if(!valid)
   {
      GlobalVariableSet("ML_STATUS_OK",0.0);
      return false;
   }
   datetime now=TimeGMT();
   GlobalVariableSet("ML_STATUS_TS_GMT",(double)now);
   GlobalVariableSet("ML_STATUS_LAST_HTTP_OK_GMT",(double)now);
   GlobalVariableSet("ML_STATUS_OK",1.0);
   return true;
}

bool ML_GetGovernanceRule(const long magic,const string symbol,
                          int &bias,double &risk_mult,bool &pause_entries)
{
   bias=0;
   risk_mult=1.0;
   pause_entries=false;
   return true;
}

bool ML_EvaluateProposal(const long magic,const string symbol,
                         const string direction,const double requested_risk_pct,
                         MacroLyncSidecarDecision &decision)
{
   decision.verdict=ML_SIDECAR_ABSTAIN;
   decision.risk_ceiling_pct=0.0;
   decision.bias=0;
   decision.risk_mult=1.0;
   decision.pause_entries=false;
   decision.reason_code="INVALID_PROPOSAL";
   string side=direction;
   StringToUpper(side);
   if((side!="BUY" && side!="SELL") || !MathIsValidNumber(requested_risk_pct) ||
      requested_risk_pct<=0.0 || StringLen(symbol)==0) return false;
   decision.verdict=ML_SIDECAR_APPROVE;
   decision.risk_ceiling_pct=requested_risk_pct;
   decision.reason_code="OBSERVATIONAL_ONLY_NO_APP_RESTRICTION";
   return true;
}
#endif
