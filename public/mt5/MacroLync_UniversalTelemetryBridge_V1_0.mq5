#property strict
#property version "1.00"
#property description "MacroLync universal MT5 telemetry adapter. Observational only; no trading functions."

#include <MacroLyncUniversalTelemetry.mqh>

input string InpMacroLyncBaseUrl = "https://fidulync.vercel.app";
input string InpMacroLyncClientToken = "";
input string InpEAId = "user.mt5.ea";
input string InpEAVersion = "1.0.0";
input string InpInstanceId = "";\nstring gMacroLyncInstanceId = "";
input int InpTelemetrySeconds = 60;
input int InpHttpTimeoutMs = 5000;

void OnTimer()
{
   string message;
   if(!MLU_SendAccountTelemetry(
      InpMacroLyncBaseUrl,
      InpMacroLyncClientToken,
      InpEAId,
      InpEAVersion,
      gMacroLyncInstanceId,
      InpHttpTimeoutMs,
      message))
   {
      Print("MacroLync universal telemetry: ", message);
      return;
   }
   Print("MacroLync universal telemetry: ", message);
}

int OnInit()
{
   if(StringLen(InpMacroLyncClientToken) < 32)
      Print("Set a unique MacroLync API client token in the EA inputs; do not hard-code it into source.");
   gMacroLyncInstanceId = InpInstanceId;\n   StringTrimLeft(gMacroLyncInstanceId);\n   StringTrimRight(gMacroLyncInstanceId);\n   if(gMacroLyncInstanceId == \"\")\n      gMacroLyncInstanceId = \"mt5-chart-\" + IntegerToString((long)ChartID());\n   int cadence = (int)MathMax(60, InpTelemetrySeconds);
   if(InpTelemetrySeconds < 60)
      Print("MacroLync telemetry cadence is clamped to 60 seconds.");
   EventSetTimer(cadence);
   Print("MacroLync universal MT5 telemetry adapter started in observational-only mode.");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}
