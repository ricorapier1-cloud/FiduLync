export default function EABridgeDiagnostics() {
  const macroContextSchema = {
    schema_version: '2.0.0',
    generated_at_utc: 'ISO-8601 UTC timestamp',
    timezone: 'Africa/Lagos',
    research_context: {
      research_status: 'RESEARCH_CONTEXT_AVAILABLE | INSUFFICIENT_EVIDENCE',
      research_direction: 'BUY | SELL | NONE',
      direction_semantics: 'FUNDAMENTAL_BIAS_NOT_TRADE_SIGNAL',
      fundamental_bias: 'BULLISH | BEARISH | NEUTRAL',
      bias_score: 'number | null',
      confidence: 'HIGH | MODERATE | LOW | INSUFFICIENT_EVIDENCE',
      macro_conviction_score: 'number | null',
      macro_conviction_blockers: 'string[]',
      news_lockout_active: 'boolean',
      point_in_time_integrity: { status: 'VERIFIED | NOT_VERIFIED | UNAVAILABLE', historicalValidationEligible: false },
      strategy_validation: { status: 'NOT_VALIDATED | VALIDATED', verified: false },
      provenance: { as_of_utc: 'ISO-8601 UTC timestamp', source_mode: 'fallback | provider | partial' },
    },
    execution_clearance: {
      authorized: 'boolean',
      execution_status: 'CLEARED | HALF_RISK | LOCKOUT',
      direction: 'BUY | SELL | NONE',
      kill_switch_active: 'boolean',
      risk_limit_pct: 'number from 0 to 1',
      lockout_reason: 'string | null',
      sovereign_shield_status: 'NORMAL | ELEVATED_VOLATILITY_HALF_RISK | BLACK_SWAN_LOCKOUT | DATA_UNAVAILABLE',
      daily_governance: 'account/execution telemetry; never used to rewrite research context',
    },
  };
  const goldContextSchema = {
    generatedAtUtc: 'ISO-8601 UTC',
    overallState: 'AVAILABLE | INSUFFICIENT_EVIDENCE | UNAVAILABLE',
    goldBiasScore: null,
    directionalVerdict: 'BULLISH | BEARISH | NEUTRAL | INSUFFICIENT_EVIDENCE',
    evidenceCoveragePct: 'number | null',
    liquidityRegime: 'RISK_ON_CARRY | NEUTRAL_BALANCED | RISK_OFF_DELEVERAGING | INSUFFICIENT_EVIDENCE',
    drivers: { DFII10: null, T10YIE: null, DGS2: null, DTB3: null, VIXCLS: null },
    cot: { market: 'COMEX GOLD (088691)', nonCommercialNet: null, reportDate: null },
  };
  const heartbeatSchema = {
    login: 'string',
    server: 'string',
    broker: 'string | null',
    accountEquity: 'positive broker-reported number',
    accountBalance: 'positive broker-reported number',
    dailyClosedTrades: 'nonnegative account-wide integer',
    dailyLosses: 'nonnegative account-wide integer not greater than dailyClosedTrades',
    dailyStatsTimeBasis: 'BROKER_SERVER_DAY',
    timestampUtc: 'fresh ISO-8601 timestamp with timezone',
    openCurrencyLegs: 'string[] | null',
  };

  return (
    <section id="ea-diagnostics" className="macro-section scroll-mt-24" aria-labelledby="ea-diagnostics-title">
      <details className="rounded-xl border border-white/10 bg-[#0b1119] p-4 sm:p-5">
        <summary id="ea-diagnostics-title" className="cursor-pointer list-none font-mono text-sm font-semibold text-slate-100">
          <span className="text-emerald-300">ZONE 4</span> · EA BRIDGE &amp; SYSTEM DIAGNOSTICS · API SCHEMA ONLY · EXPAND
        </summary>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <article className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-100">Unified MT5 Macro Context</h3>
            <p className="mt-1 text-xs text-slate-400">API response contract example only—not live market data. Research direction is a fundamental bias, not a trade signal; account and kill-switch state are isolated under execution clearance.</p>
            <code className="mt-2 block break-all rounded bg-black/30 p-2 text-[11px] text-emerald-300">GET /api/v2/macro-context?symbol=EURUSD</code>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-white/10 bg-black/30 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(macroContextSchema, null, 2)}</pre>
          </article>
          <article className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-100">Dedicated XAU/USD Context</h3>
            <p className="mt-1 text-xs text-slate-400">Gold API response contract example only—not live market data. Runtime Treasury, CBOE VIX and CFTC fields are populated only from provider observations.</p>
            <code className="mt-2 block break-all rounded bg-black/30 p-2 text-[11px] text-emerald-300">GET /api/v1/xauusd-context</code>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-white/10 bg-black/30 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(goldContextSchema, null, 2)}</pre>
          </article>
        </div>
        <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-slate-300">
          <b className="font-mono text-emerald-300">MQL5 CONNECTION GUIDE</b>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Add <code>https://fidulync.vercel.app</code> to the MT5 terminal WebRequest allow-list.</li>
            <li>The contract is EA-agnostic, not symbol-agnostic: the API governs configured G8 FX pairs and XAUUSD. Unsupported symbols return an error and must remain blocked.</li>
            <li>Use <code>MACRO_API_TOKEN</code> for read-only macro context. Configure <code>MT5_ACCOUNT_INGEST_TOKEN</code> for heartbeat writes; once configured, it is the only credential accepted by that route. Set it in the bridge&apos;s <code>InpMt5IngestToken</code> input and in the account publisher. Macro context also accepts <code>x-macro-key</code>. Never put secrets in URLs, logs, or shared source files. The global kill switch uses a separate <code>MACRO_KILL_SWITCH_TOKEN</code>, kept only in the current browser session when operating its control.</li>
            <li>Fail closed on HTTP errors, stale or insufficient research evidence, unverified event calendars, and missing execution clearance.</li>
            <li>Read macro evidence from <code>research_context</code> only. Treat <code>execution_clearance</code> as a separate authorization envelope; neither section is a promise of profitability. Each EA remains responsible for technical confirmation, broker-native sizing, spread, and account-side protections.</li>
            <li>Heartbeat payloads must match the validated schema below, use account-wide broker equity, balance, and daily counts, and supply a timezone-aware timestamp. Broker quotes, candles and spread data are not part of this governance channel.</li>
          </ol>
          <pre className="mt-3 overflow-auto rounded-lg border border-white/10 bg-black/30 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(heartbeatSchema, null, 2)}</pre>
          <a className="mt-3 inline-flex text-emerald-300 underline" href="/mql5/MacroLyncBridge.mqh" download>Download MacroLyncBridge.mqh</a>
        </div>
      </details>
    </section>
  );
}
