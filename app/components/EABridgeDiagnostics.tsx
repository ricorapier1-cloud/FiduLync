export default function EABridgeDiagnostics() {
  const macroContextSchema = {
    schema_version: '1.0.0',
    generated_at_utc: 'ISO-8601 UTC timestamp',
    timezone: 'Africa/Lagos',
    macro_bias_score: 'number from -100 to 100 | null',
    directional_regime: 'BULLISH | BEARISH | NEUTRAL | INSUFFICIENT_EVIDENCE',
    event_lockout: 'boolean',
    lockout_reason: 'string | null',
    next_catalyst_utc: 'ISO-8601 UTC timestamp | null',
    minutes_to_release: 'signed number | null',
    global_kill_switch: { active: 'boolean', reason: 'string | null', updated_at_utc: 'ISO-8601 UTC timestamp' },
    risk_multiplier: '0 | 0.5 | 1',
    research_fields: 'Fundamental research is independent of MT5 heartbeat availability.',
    execution_clearance: 'Existing v1.0.0 fields; account and kill-switch state govern execution, not research.',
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
    floatingPnl: 'broker-reported floating profit plus swap, account deposit currency',
    activeSpreadPoints: 'broker-reported spread points for activeSpreadSymbol',
    activeSpreadSymbol: 'string',
    exposureByCurrency: 'currency -> signed aggregate lots; no currency conversion',
    rollingSevenDayDrawdownPct: 'calculated server-side from persisted equity history; not submitted by the EA',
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
            <code className="mt-2 block break-all rounded bg-black/30 p-2 text-[11px] text-emerald-300">GET /api/v1/macro-context?symbol=EURUSD</code>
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
            <li>Use <code>MACRO_API_TOKEN</code> for read-only macro context. Configure <code>MT5_ACCOUNT_INGEST_TOKEN</code> for heartbeat writes; once configured, it is the only credential accepted by that route. Set it in the bridge&apos;s <code>InpMt5IngestToken</code> input and in the account publisher. Macro context also accepts <code>x-macro-key</code>. Never put secrets in URLs, logs, or shared source files. The global kill switch uses a separate <code>MACRO_KILL_SWITCH_TOKEN</code>, exchanged for a short-lived HttpOnly, Secure, SameSite=Strict browser cookie when operating its control.</li>
            <li>Fail closed on HTTP errors, insufficient evidence, event lockout, active global kill switch, and missing execution clearance. Run bridge requests from a bounded timer, not from OnTick.</li>
            <li>Read macro evidence from <code>research_context</code> only. Treat <code>execution_clearance</code> as a separate authorization envelope; neither section is a promise of profitability. Each EA remains responsible for technical confirmation, broker-native sizing, spread, and account-side protections.</li>
            <li>Heartbeat payloads must match the validated schema below, use account-wide broker equity, balance, floating PnL, active spread, currency exposure and daily counts, and supply a timezone-aware timestamp. Seven-day drawdown is calculated server-side from persisted equity history.</li>
          </ol>
          <pre className="mt-3 overflow-auto rounded-lg border border-white/10 bg-black/30 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(heartbeatSchema, null, 2)}</pre>
          <a className="mt-3 inline-flex text-emerald-300 underline" href="/mql5/MacroLyncBridge.mqh" download>Download MacroLyncBridge.mqh</a>
        </div>
      </details>
    </section>
  );
}
