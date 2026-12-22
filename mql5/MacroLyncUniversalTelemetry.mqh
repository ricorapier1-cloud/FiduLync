#ifndef MACROLYNC_UNIVERSAL_TELEMETRY_MQH
#define MACROLYNC_UNIVERSAL_TELEMETRY_MQH

// Platform adapter for MQL5 EAs. This include reports account/portfolio
// observations only. It never sends, modifies or closes broker orders.

string MLU_JsonEscape(string value)
{
   StringReplace(value, "\\", "\\\\");
   StringReplace(value, "\"", "\\\"");
   StringReplace(value, "\r", "\\r");
   StringReplace(value, "\n", "\\n");
   StringReplace(value, "\t", "\\t");
   return value;
}

string MLU_JsonQuote(string value)
{
   return "\"" + MLU_JsonEscape(value) + "\"";
}

bool MLU_IsSupportedSymbol(const string symbol)
{
   int length = StringLen(symbol);
   if(length < 1 || length > 32) return false;
   for(int i = 0; i < length; i++)
   {
      ushort ch = StringGetCharacter(symbol, i);
      bool valid = (ch >= 'A' && ch <= 'Z')
         || (ch >= 'a' && ch <= 'z')
         || (ch >= '0' && ch <= '9')
         || ch == '.' || ch == '_' || ch == '-' || ch == '#';
      if(!valid) return false;
   }
   return true;
}

void MLU_AddSymbol(string &symbols[], const string symbol)
{
   if(!MLU_IsSupportedSymbol(symbol) || ArraySize(symbols) >= 64) return;
   for(int i = 0; i < ArraySize(symbols); i++)
      if(symbols[i] == symbol) return;
   int size = ArraySize(symbols);
   if(ArrayResize(symbols, size + 1) == size + 1)
      symbols[size] = symbol;
}

string MLU_UtcTimestamp()
{
   MqlDateTime value;
   TimeToStruct(TimeGMT(), value);
   return StringFormat("%04d-%02d-%02dT%02d:%02d:%02dZ",
      value.year, value.mon, value.day, value.hour, value.min, value.sec);
}

string MLU_JoinSymbolsJson(const string &symbols[])
{
   string result = "[";
   for(int i = 0; i < ArraySize(symbols); i++)
   {
      if(i > 0) result += ",";
      result += MLU_JsonQuote(symbols[i]);
   }
   return result + "]";
}

bool MLU_SendAccountTelemetry(
   const string baseUrl,
   const string clientToken,
   const string eaId,
   const string eaVersion,
   const string instanceId,
   const int timeoutMs,
   string &resultMessage
)
{
   resultMessage = "";
   if(StringLen(clientToken) < 32 || StringLen(clientToken) > 512
      || StringLen(eaId) < 1 || StringLen(eaId) > 128
      || StringLen(eaVersion) < 1 || StringLen(eaVersion) > 128
      || StringLen(instanceId) < 1 || StringLen(instanceId) > 128)
   {
      resultMessage = "Invalid MacroLync API token or EA identity.";
      return false;
   }

   string base = baseUrl;
   StringTrimLeft(base);
   StringTrimRight(base);
   while(StringLen(base) > 0 && StringSubstr(base, StringLen(base) - 1, 1) == "/")
      base = StringSubstr(base, 0, StringLen(base) - 1);
   if(StringFind(base, "https://") != 0)
   {
      resultMessage = "MacroLync telemetry requires an HTTPS base URL.";
      return false;
   }

   long login = (long)AccountInfoInteger(ACCOUNT_LOGIN);
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   if(login <= 0 || StringLen(currency) != 3)
   {
      resultMessage = "MT5 account identity or currency is unavailable.";
      return false;
   }

   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double margin = AccountInfoDouble(ACCOUNT_MARGIN);
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   if(!MathIsValidNumber(balance) || !MathIsValidNumber(equity)
      || !MathIsValidNumber(margin) || !MathIsValidNumber(freeMargin)
      || balance < 0 || equity < 0 || margin < 0 || freeMargin < 0)
   {
      resultMessage = "MT5 account metrics failed numeric validation.";
      return false;
   }

   int openPositions = PositionsTotal();
   double floatingPnl = 0.0;
   string symbols[];
   ArrayResize(symbols, 0);
   MLU_AddSymbol(symbols, _Symbol);
   for(int i = 0; i < openPositions; i++)
   {
      string positionSymbol = PositionGetSymbol(i);
      if(positionSymbol == "") continue;
      MLU_AddSymbol(symbols, positionSymbol);
      floatingPnl += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   }
   if(!MathIsValidNumber(floatingPnl))
   {
      resultMessage = "MT5 floating P/L failed numeric validation.";
      return false;
   }

   string timestamp = MLU_UtcTimestamp();
   string requestId = IntegerToString((long)TimeGMT()) + "-" + IntegerToString((long)GetTickCount());
   string brokerName = AccountInfoString(ACCOUNT_COMPANY);
   string brokerServer = AccountInfoString(ACCOUNT_SERVER);
   bool terminalConnected = (bool)TerminalInfoInteger(TERMINAL_CONNECTED);
   bool terminalTradeAllowed = (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED);

   string payload = "{"
      + "\"contract_version\":\"1.0.0\","
      + "\"request_id\":" + MLU_JsonQuote(requestId) + ","
      + "\"client_timestamp_utc\":" + MLU_JsonQuote(timestamp) + ","
      + "\"ea\":{"
         + "\"ea_id\":" + MLU_JsonQuote(eaId) + ","
         + "\"ea_version\":" + MLU_JsonQuote(eaVersion) + ","
         + "\"instance_id\":" + MLU_JsonQuote(instanceId) + ","
         + "\"platform\":\"MT5\""
      + "},"
      + "\"broker\":{"
         + "\"name\":" + MLU_JsonQuote(brokerName) + ","
         + "\"server\":" + MLU_JsonQuote(brokerServer)
      + "},"
      + "\"account\":{"
         + "\"reference\":" + MLU_JsonQuote(IntegerToString(login)) + ","
         + "\"currency\":" + MLU_JsonQuote(currency) + ","
         + "\"balance\":" + DoubleToString(balance, 8) + ","
         + "\"equity\":" + DoubleToString(equity, 8) + ","
         + "\"margin\":" + DoubleToString(margin, 8) + ","
         + "\"free_margin\":" + DoubleToString(freeMargin, 8)
      + "},"
      + "\"portfolio\":{"
         + "\"open_positions\":" + IntegerToString(openPositions) + ","
         + "\"floating_pnl\":" + DoubleToString(floatingPnl, 8)
      + "},"
      + "\"symbols\":" + MLU_JoinSymbolsJson(symbols) + ","
      + "\"metrics\":{"
         + "\"terminal_connected\":" + (terminalConnected ? "true" : "false") + ","
         + "\"terminal_trade_allowed\":" + (terminalTradeAllowed ? "true" : "false")
      + "}"
   + "}";

   char requestData[];
   int copied = StringToCharArray(payload, requestData, 0, WHOLE_ARRAY, CP_UTF8);
   if(copied <= 1)
   {
      resultMessage = "Could not encode MacroLync telemetry payload.";
      return false;
   }
   ArrayResize(requestData, copied - 1);

   char responseData[];
   string responseHeaders;
   string headers = "Authorization: Bearer " + clientToken
      + "\r\nContent-Type: application/json\r\nAccept: application/json\r\n";
   int timeout = (int)MathMax(1000, MathMin(10000, timeoutMs));
   ResetLastError();
   int status = WebRequest("POST", base + "/api/v4/ea-telemetry",
      headers, timeout, requestData, responseData, responseHeaders);
   if(status != 202 && status != 200)
   {
      resultMessage = StringFormat("MacroLync telemetry HTTP %d; terminal error %d.",
         status, GetLastError());
      return false;
   }

   resultMessage = (status == 202)
      ? "TELEMETRY_ACCEPTED"
      : "DUPLICATE_IGNORED";
   return true;
}

#endif // MACROLYNC_UNIVERSAL_TELEMETRY_MQH
