import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const validation = read('../lib/macro/validationEngine.ts');
const dossier = read('../lib/macro/dossierEngine.ts');
const crossAsset = read('../lib/macro/crossAssetEngine.ts');
const profiles = read('../lib/macro/countryProfiles.ts');
const strength = read('../lib/currencyStrength.ts');
const dashboard = read('../app/components/MacroDashboard.tsx');
test('validation engine withholds unsupported historical performance claims', () => {
  assert.match(validation, /NOT_VALIDATED/);
  assert.match(validation, /HISTORICAL_REGIME_CYCLES: RegimeBacktestCycle\[\] = \[\]/);
  assert.match(validation, /winRatePct: null/);
  assert.match(validation, /avgReturnPct: null/);
  assert.match(validation, /avgDrawdownPct: null/);
});
test('pair dossier requires provider-sourced policy and inflation observations', () => {
  assert.match(dossier, /policyRateSource === 'provider'/);
  assert.match(dossier, /inflationSource === 'provider'/);
  assert.match(dossier, /essentialEvidenceVerified/);
  assert.match(dossier, /policyRateObservationDate/);
  assert.match(dossier, /inflationObservationDate/);
  assert.match(dossier, /isFreshObservation/);
  assert.match(dossier, /policyDiffBps = essentialEvidenceVerified/);
  assert.match(dossier, /baseCotRaw\.sampleSize >= 52/);
  assert.match(dossier, /quoteCotRaw\.sampleSize >= 52/);
  assert.match(dossier, /cotPercentileDiff = baseCot && quoteCot/);
  assert.match(dossier, /: null;/);
  assert.match(dossier, /INSUFFICIENT EVIDENCE — NO RELIABLE CONCLUSION/);
  assert.doesNotMatch(dossier, /gdpGrowthYoY \?\? 1\.0|unemploymentRate \?\? 4\.0/);
});
test('cross-asset engine does not embed fabricated market levels', () => {
  for (const value of ['4.45', '1.95', '124.8', '14.6', '2680.0', '71.4', '75.2', '4.12', '312']) {
    assert.doesNotMatch(crossAsset, new RegExp(value.replace('.', '\\.'), 'g'));
  }
  assert.ok(crossAsset.includes("freshness: treasury || vixObservation || wti !== null || brent !== null ? 'LATEST PUBLISHED' : 'UNAVAILABLE'"));
});
test('country profile engine does not publish hardcoded macro baselines', () => {
  assert.match(profiles, /return \[\]/);
  assert.doesNotMatch(profiles, /gdpGrowthYoY: 2\.7|unemploymentRate: 4\.1/);
});
test('currency strength uses the evidence-gated eight-currency conviction engine', () => {
  assert.match(strength, /getEightCurrencyConviction/);
  assert.match(strength, /normalizedScore === null/);
  assert.match(read('../lib/macro/convictionEngine.ts'), /INSUFFICIENT_EVIDENCE/);
});
test('dashboard marks cross-asset values unavailable until verified feeds exist', () => {
  assert.ok(dashboard.includes('CBOE daily close'));
  assert.ok(dashboard.includes('US 10Y benchmark'));
  assert.ok(dashboard.includes('10Y TIPS real yield'));
  assert.match(dashboard, /snapshot\.providerStatus\?\.length/);
  assert.doesNotMatch(dashboard, /FRED \(St\. Louis Fed\)[\s\S]{0,200}HEALTHY/);
  assert.doesNotMatch(dashboard, /4\.35%|2\.05%|14\.80|\$76\.40|\$2,740/);
});
test('US BLS and BEA adapters preserve observation dates and do not synthesize values', () => {
  const macroData = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  assert.match(macroData, /getBlsUsdUpdates/);
  assert.match(macroData, /getBeaRealGdpYoY/);
  assert.match(macroData, /unemploymentObservationDate/);
  assert.match(macroData, /gdpObservationDate/);
  assert.match(types, /wageGrowthYoY\?: number/);
});
test('macro snapshot persistence uses the protected payload table and preserves source snapshots', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /from\('macro_snapshot_payloads'\)/);
  assert.match(macroData, /upsert\(/);
  assert.match(macroData, /snapshot_key: 'global'/);
  assert.doesNotMatch(macroData, /from\('macro_snapshots'\)\s*\.select\('payload,refreshed_at'\)/);
});
test('BIS policy rates and CPI are connected for G8 with source provenance', () => {
  const macroData = read('../lib/macroData.ts');
  const macroTypes = read('../types/macro.ts');
  assert.match(macroData, /WS_CBPOL/);
  assert.match(macroData, /WS_LONG_CPI/);
  assert.match(macroData, /policyRateProvider = 'BIS'/);
  assert.match(macroData, /inflationProvider = 'BIS'/);
  assert.match(macroTypes, /policyRateProvider\?: string/);
  assert.match(macroTypes, /inflationProvider\?: string/);
});
test('dossier distinguishes real policy-rate proxies from market real yields', () => {
  const types = read('../types/macro.ts');
  const dossier = read('../lib/macro/dossierEngine.ts');
  const contextRoute = read('../app/api/v1/macro-context/route.ts');
  assert.match(types, /realPolicyRateDiffBps: number \| null/);
  assert.match(dossier, /realPolicyRateDiffBps/);
  assert.match(contextRoute, /real_policy_rate_diff_bps/);
  assert.match(contextRoute, /real_yield_diff_bps: null/);
});
test('provider health is attributed to the actual source, not any provider flag', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.match(telemetry, /policyRateProvider === 'ECB'/);
  assert.match(telemetry, /inflationProvider === 'World Bank'/);
  assert.match(telemetry, /policyRateProvider === 'Bank of Canada'/);
  assert.match(telemetry, /BIS Statistics \/ G8 policy rates & CPI/);
});
test('normalized macro observations retain source, period, provenance and honest unknown release dates', () => {
  const persistence = read('../lib/macro/observationPersistence.ts');
  const macroData = read('../lib/macroData.ts');
  assert.match(persistence, /from\('macro_observations'\)/);
  assert.match(persistence, /onConflict: 'source_hash'/);
  assert.match(persistence, /source_hash/);
  assert.match(persistence, /released_at: null/);
  assert.match(persistence, /observation_period/);
  assert.match(macroData, /persistMacroObservations\(safeSnapshot\)/);
});
test('G10 Nordic policy rates use official no-key central-bank sources', () => {
  const international = read('../lib/internationalMacro.ts');
  const macroData = read('../lib/macroData.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.match(international, /api\.riksbank\.se\/swea\/v1\/Observations\/Latest\/SECBREPOEFF/);
  assert.match(international, /data\.norges-bank\.no\/api\/data\/IR\/B\.KPRA\.SD\.R/);
  assert.match(macroData, /policyRateProvider = 'Sveriges Riksbank'/);
  assert.match(macroData, /policyRateProvider = 'Norges Bank'/);
  assert.match(telemetry, /Sveriges Riksbank policy rate/);
  assert.match(telemetry, /Norges Bank policy rate/);
});
test('complete G10 status requires fresh provider observations, not annual historical fallbacks', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /isFreshProviderObservation\(currency\.policyRateObservationDate, 180\)/);
  assert.match(macroData, /isFreshProviderObservation\(currency\.inflationObservationDate, 45\)/);
});
test('BIS monthly CPI adapter maps Sweden and Norway when official observations exist', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /SE: 'SEK', NO: 'NOK'/);
  assert.match(macroData, /WS_LONG_CPI/);
});
test('cron provenance distinguishes live macro data from a reference-only economic calendar', () => {
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.match(cron, /LIVE_MACRO_CALENDAR_UNAVAILABLE/);
  assert.match(cron, /hasLiveMacroData/);
  assert.match(cron, /hasLiveCalendar/);
  assert.match(cron, /status === 'partial'/);
  assert.doesNotMatch(cron, /snapshot\.source === 'partial'\s*\?\s*'PARTIAL_LIVE'/);
});
test('EIA adapter validates daily WTI and Brent observations and preserves published dates', () => {
  const macroData = read('../lib/macroData.ts');
  const macroTypes = read('../types/macro.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(macroData, /process\.env\.EIA_API_KEY/);
  assert.match(macroData, /PET\.RWTC\.D/);
  assert.match(macroData, /PET\.RBRTE\.D/);
  assert.match(macroData, /EIA latest observation is stale or invalid/);
  assert.match(macroData, /observationDate: wti\.period/);
  assert.match(macroTypes, /energyMarkets\?: EnergyMarkets/);
  assert.match(dashboard, /EIA Brent–WTI spot spread/);
  assert.match(dashboard, /not intraday futures or live ticks/);
});
test('EIA crude feed is reported independently and cannot promote macro snapshot provenance', () => {
  const macroData = read('../lib/macroData.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.ok(macroData.includes('snapshot.energyMarkets = eiaResult.value; hasAnyProviderData = true;'));
  assert.doesNotMatch(macroData, /snapshot\.energyMarkets = eiaResult\.value;\s*hasMacroData = true/);
  assert.match(telemetry, /U\.S\. Energy Information Administration \(WTI \/ Brent\)/);
});
test('CFTC COT retrieval is cached between weekly publications and tolerates slower official responses', () => {
  const macroData = read('../lib/macroData.ts');
  const cftc = macroData.slice(macroData.indexOf('async function getCftcCot'), macroData.indexOf('async function getLiveProviderSnapshot'));
  assert.match(cftc, /getCachedData\('macro:cftc-cot-v2'/);
  assert.match(cftc, /AbortSignal\.timeout\(20_000\)/);
  assert.match(cftc, /6 \* 60 \* 60/);
  assert.match(cftc, /reportDate: latest\.date/);
});
test('macro fallback is empty and never synthesizes zero policy or inflation observations', () => {
  const macroData = read('../lib/macroData.ts');
  const fallbackFn = macroData.slice(macroData.indexOf('export function getFallbackSnapshot()'), macroData.indexOf('function mergeWithFallback'));
  const mergeFn = macroData.slice(macroData.indexOf('function mergeWithFallback'), macroData.indexOf('function isRecord'));
  assert.match(fallbackFn, /EMPTY_SNAPSHOT/);
  assert.doesNotMatch(fallbackFn, /policyRate:|inflation:|Awaiting Provider Feed/);
  assert.match(mergeFn, /currencies: snapshot\.currencies/);
  assert.doesNotMatch(mergeFn, /new Map\(fallback\.currencies/);
  assert.match(macroData, /return getFallbackSnapshot\(\);/);
  const macroEngine = read('../lib/macroEngine.ts');
  assert.match(macroEngine, /cotPositionDiff: number \| null/);
  assert.match(macroEngine, /roroScore: number \| null/);
  assert.match(macroEngine, /const roroScore = null/);
  assert.doesNotMatch(macroEngine, /const roroScore = 0/);
});
test('pair dossier does not fabricate fallback policy or inflation rates when missing', () => {
  const dossier = read('../lib/macro/dossierEngine.ts');
  assert.doesNotMatch(dossier, /\?\? 3\.5|\?\? 4\.75|\?\? 2\.5|\?\? 2\.8/);
});
test('market quote feeds include G8 currency pairs for Finnhub and Frankfurter', () => {
  const marketFeeds = read('../lib/marketFeeds.ts');
  for (const symbol of ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD']) {
    assert.match(marketFeeds, new RegExp(symbol));
  }
});
test('Frankfurter daily ECB reference rates are never promoted to timestamped intraday market quotes', () => {
  const macroData = read('../lib/macroData.ts');
  const feeds = read('../lib/marketFeeds.ts');
  const types = read('../types/macro.ts');
  assert.match(macroData, /async function getFrankfurterRates/);
  assert.match(macroData, /snapshot\.ecbRates = frankfurterResult\.value/);
  assert.match(types, /ecbRates\?: Record<string, number>/);
  assert.doesNotMatch(feeds, /Frankfurter|payload\.date/);
});
test('provider quotes reject stale, future, crossed and malformed MT5 observations before macro use', () => {
  const feeds = read('../lib/marketFeeds.ts');
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  assert.match(feeds, /quoteAgeMs < -30_000 \|\| quoteAgeMs > MAX_QUOTE_AGE_MS/);
  assert.match(feeds, /now - quoteTimeMs < -30_000 \|\| now - quoteTimeMs > MAX_QUOTE_AGE_MS/);
  assert.match(feeds, /ask < bid/);
  assert.match(macroContext, /rawAgeMs >= -5 \* 60_000/);
  assert.match(macroContext, /timestampValid \? Math\.max\(0, rawAgeMs\) : null/);
  assert.match(macroContext, /mid: freshness === 'STALE' \? null : quote\.price/);
});
test('FRED and Finnhub API keys are used only behind explicit provider approval', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /FRED_DATA_STORAGE_PERMISSION_APPROVED\?\.trim\(\)\.toLowerCase\(\) !== 'false'/);
  assert.match(macroData, /FINNHUB_PERSONAL_PLAN_ACTIVE === 'true'/);
});
test('official Treasury TIPS series joins using the real-yield field and powers the no-key gold fallback', () => {
  const treasury = read('../lib/treasuryData.ts');
  const gold = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(treasury, /row\.values\.TC_10YEAR/);
  assert.doesNotMatch(treasury, /row\.values\.BC_10YEAR\]\)/);
  assert.match(gold, /treasuryHistory\.map\(\(item\) => \(\{ date: item\.date, value: item\.real10YPct \}\)\)/);
  assert.match(gold, /snapshotVix/);
  assert.match(gold, /cot\.nonCommercialNet/);
});
test('gold refresh route reuses the synchronized macro snapshot and CBOE observation', () => {
  const route = read('../app/api/macro/gold-context/route.ts');
  assert.match(route, /getMacroSnapshot\(\)/);
  assert.match(route, /buildGoldMacroContext\(snapshot\)/);
});
test('forward economic calendar is cached, multi-provider and pair-specific with fail-closed expiry', () => {
  const macroData = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  const signals = read('../app/api/v1/intraday-signals/route.ts');
  const topPairs = read('../app/api/v1/top-pairs/route.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  const calendarModule = read('../public/mql5/QuantCoreEconomicCalendar.mqh');
  assert.match(macroData, /getCachedData\('macro:calendar:faireconomy:v2', getFairEconomyCatalysts, 10_800\)/);
  assert.match(types, /calendarProvider\?: 'FAIRECONOMY_PUBLIC'/);
  assert.match(macroContext, /getPairCalendarRisk\(snapshot, symbol\)/);
  assert.match(macroContext, /event_risk_status: calendarVerified \? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR'/);
  assert.match(macroContext, /news_lockout: newsLockoutActive/);
  assert.match(macroContext, /macroConviction\.thresholdMet/);
  assert.match(signals, /calendarVerified: calendarRisk\.verified/);
  assert.match(signals, /eventRiskAuthority: 'MACROLYNC_FORWARD_CALENDAR_PLUS_MT5_NATIVE'/);
  assert.match(signals, /getPairCalendarRisk\(snapshot, symbol/);
  assert.match(topPairs, /eventRiskStatus: calendarRisk\.verified \? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR'/);
  assert.match(topPairs, /eventRiskLockout: calendarRisk\.lockoutActive/);
  assert.match(macroData, /macro:calendar:faireconomy:v2/);
  assert.match(macroData, /macro:calendar:finnhub:v2/);
  assert.match(macroData, /macro:calendar:fmp:v2/);
  assert.match(macroData, /72 \* 60 \* 60_000/);
  assert.match(macroData, /payload\.some\(\(item\) => !isRecord\(item\)\)/);
  assert.match(heartbeat, /eventRiskStatus: calendarRisk\?\.verified \? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR'/);
  assert.match(heartbeat, /newsLockoutActive: eventRiskLockoutActive/);
  assert.match(heartbeat, /getPairCalendarRisk\(snapshot, supportedGovernanceSymbol\)/);
  assert.match(heartbeat, /eventRiskReason:/);
  assert.match(calendarModule, /CalendarValueHistory/);
  assert.match(calendarModule, /CalendarEventById/);
  assert.match(calendarModule, /MQL_TESTER/);
  assert.match(calendarModule, /QCIsEconomicEventLocked/);
  assert.match(calendarModule, /NATIVE_CALENDAR_VERIFIED_CLEAR/);
});
test('Swissquote quote caching is per instrument so satellite selection cannot refetch every core pair', () => {
  const route = read('../app/api/v1/live-quotes/route.ts');
  assert.match(route, /macro:swissquote-bbo-v1:' \+ instrument\.symbol/);
  assert.doesNotMatch(route, /macro:swissquote-bbo-v1' \+ ':' \+ \(satelliteInstrument/);
});
test('Supabase REST helper uses the canonical server credential and remains strictly read-only', () => {
  const adapter = read('../lib/supabaseAdmin.ts');
  const adminClient = read('../lib/serverSupabase.ts');
  const serviceKeyPrecedence = 'process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY';
  assert.ok(adapter.includes(serviceKeyPrecedence));
  assert.ok(adminClient.includes(serviceKeyPrecedence));
  assert.match(adapter, /method: 'GET'/);
  assert.match(adapter, /export async function supabaseRead/);
  assert.doesNotMatch(adapter, /persistLicense|recordTransaction|upsertHeartbeat|supabaseInsert|method: 'POST'|method: 'PATCH'|method: 'DELETE'/);
});
test('live quote API rounds each instrument to its display precision before JSON serialization', () => {
  const route = read('../app/api/v1/live-quotes/route.ts');
  assert.match(route, /quote\.symbol === 'XAUUSD' \? 2 : quote\.symbol === 'USDJPY' \? 3 : 5/);
  assert.match(route, /Number\(value\.toFixed\(digits\)\)/);
});
test('gold research cards wrap long values and desk execution workflow is placed once before research detail', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.equal((dashboard.match(/07 \/ XAUUSD DEDICATED RESEARCH/g) ?? []).length, 1);
  assert.equal((dashboard.match(/<DeskTerminal initialSnapshot=/g) ?? []).length, 1);
  assert.ok(dashboard.indexOf('<DeskTerminal initialSnapshot=') < dashboard.indexOf('06 / CROSS-ASSET TELEMETRY'));
  assert.match(dashboard, /min-w-0 break-words/);
  assert.match(dashboard, /text-sm sm:text-lg/);
  assert.match(dashboard, /3M CMT · TREASURY PROXY/);
});
test('XAUUSD macro context engine requires verified spot, official macro series, and weekly CFTC evidence', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  const route = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(engine, /DFII10/);
  assert.match(engine, /T10YIE/);
  assert.match(engine, /DGS2/);
  assert.match(engine, /DTB3/);
  assert.match(engine, /BAMLH0A0HYM2/);
  assert.match(engine, /VIXCLS/);
  assert.match(engine, /cftc_contract_market_code/);
  assert.match(engine, /088691/);
  assert.match(engine, /rollingZScore/);
  assert.match(engine, /FRED_WINDOW = 65/);
  assert.match(engine, /QUOTE_MAX_AGE_MS = 60 \* 60 \* 1000/);
  assert.match(engine, /INSUFFICIENT_EVIDENCE/);
  assert.match(engine, /latencyMs/);
  assert.match(engine, /goldBiasScore: number \| null/);
  assert.match(route, /MACRO_API_TOKEN/);
  assert.doesNotMatch(route, /CRON_SECRET/);
  assert.match(route, /status: 401/);
  assert.match(route, /timingSafeEqual/);
});
test('XAUUSD fallback spot never fabricates bid, ask, or spread from a mid-only feed', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(engine, /source: 'XAUS'/);
  assert.match(engine, /bid: null, ask: null, mid/);
  assert.match(engine, /spreadUsd: null/);
});
test('authenticated macro bridge accepts the configured MACRO_API_TOKEN through constant-time comparison', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  assert.match(route, /process\.env\.MACRO_API_TOKEN\?\.trim\(\)/);
  assert.match(route, /timingSafeEqual/);
  assert.match(route, /candidate, secret/);
  assert.match(route, /consumePersistentRateLimit/);
});
test('intraday signal engine blocks stale quotes, weak macro bias and missing shield evidence while leaving lot sizing to the EA', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const engine = read('../lib/quant/intradaySignalEngine.ts');
  const route = read('../app/api/v1/intraday-signals/route.ts');
  assert.match(desk, /intradaySignals\.map/);
  assert.match(route, /buildIntradaySignal/);
  assert.match(route, /evaluateMarketRiskShield/);
  assert.match(engine, /input\.macroScore !== null && input\.macroScore >= \(isGold \? 20 : 25\)/);
  assert.match(engine, /LIVE_BBO_UNAVAILABLE_OR_STALE/);
  assert.match(engine, /INTRADAY_CANDLES_STALE/);
  assert.match(engine, /VIX_UNAVAILABLE/);
  assert.match(engine, /CALENDAR_UNVERIFIED/);
  assert.match(engine, /TIER_ONE_EVENT_LOCKOUT/);
  assert.match(engine, /SHIELD_BLOCKED/);
  assert.doesNotMatch(desk, /lots >= 0\.01|setSl\(|setTp\(/);
});
test('dashboard exposes anchored research workspaces and keeps BBO presentation in the desk terminal', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const desk = read('../app/components/DeskTerminal.tsx');
  for (const anchor of ['desk-terminal', 'matrix', 'bias', 'regimes', 'gold-research', 'positioning', 'catalysts', 'health']) {
    assert.match(dashboard, new RegExp('href="#' + anchor + '"'));
  }
  assert.match(desk, /id="desk-terminal"/);
  assert.match(desk, /PUBLIC REFERENCE BBO/);
  assert.match(desk, /BROKER-VERIFIED MT5 QUOTES/);
  assert.doesNotMatch(dashboard, /api\/macro\/quotes|macro-quote-strip|LIVE · FINNHUB/);
});
test('MT5 macro bridge rejects unsupported instruments and withholds stale provider prices', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  assert.match(route, /G8_PAIRS\.includes/);
  assert.match(route, /ageMs > 120_000/);
  assert.match(route, /freshness === 'STALE' \? null : quote\.price/);
  assert.match(route, /age_ms: ageMs/);
  assert.match(route, /rawAgeMs >= -5 \* 60_000/);
  assert.match(types, /freshness: 'FRESH' \| 'STALE'/);
});
test('XAUUSD dashboard, intraday signals and MT5 context use the dedicated gold macro engine', () => {
  const page = read('../app/page.tsx');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const signals = read('../app/api/v1/intraday-signals/route.ts');
  const route = read('../app/api/v1/macro-context/route.ts');
  const goldRoute = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(page, /buildGoldMacroContext\(initialSnapshot\)/);
  assert.match(dashboard, /Gold Macro &amp; Liquidity Intelligence/);
  assert.match(signals, /isGold \? gold\.goldBiasScore/);
  assert.match(route, /const goldContext = await buildGoldMacroContext\(snapshot\)/);
  assert.match(route, /goldAvailable/);
  assert.match(route, /goldContext\?\.invalidationTriggers/);
  assert.match(goldRoute, /buildGoldMacroContext\(snapshot\)/);
  assert.match(goldRoute, /evaluateSovereignShield/);
});
test('keyed providers remain approval-gated while the public economic calendar works without a key', () => {
  const macroData = read('../lib/macroData.ts');
  const marketFeeds = read('../lib/marketFeeds.ts');
  const goldEngine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(macroData, /FRED_DATA_STORAGE_PERMISSION_APPROVED/);
  assert.match(macroData, /FINNHUB_PERSONAL_PLAN_ACTIVE === 'true'/);
  assert.match(macroData, /getCachedData\('macro:calendar:faireconomy:v2', getFairEconomyCatalysts, 10_800\)/);
  assert.match(marketFeeds, /FINNHUB_PERSONAL_PLAN_ACTIVE === 'true' && process\.env\.FINNHUB_API_KEY/);
  assert.match(goldEngine, /FRED_DATA_STORAGE_PERMISSION_APPROVED/);
});
test('Swissquote BBO future timestamps are bounded by the same 30-second clock-skew tolerance as intraday signals', () => {
  const quotes = read('../app/api/v1/live-quotes/route.ts');
  const engine = read('../lib/quant/intradaySignalEngine.ts');
  assert.match(quotes, /quoteTimestamp <= Date\.now\(\) \+ 30_000/);
  assert.match(engine, /quoteAge < -30_000/);
});
test('Swissquote BBO timestamp parsing accepts parent-level item timestamps and numeric Unix timestamps', () => {
  const quotes = read('../app/api/v1/live-quotes/route.ts');
  assert.ok(quotes.includes('raw.ts ?? item.ts'));
  assert.ok(quotes.includes('/^\\d{10,13}$/'));
  assert.match(quotes, /getCachedData\('macro:swissquote-bbo-v1:' \+ instrument\.symbol/);
  assert.ok(quotes.includes("ageMs > 60_000 ? 'STALE'"));
});
test('GDP quarter parsing uses a real digit matcher', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.ok(dashboard.includes('period?.match(/^(\\d{4})Q([1-4])$/)'));
});
test('cached FRED observations are excluded when storage permission is not approved', () => {
  const macroData = read('../lib/macroData.ts');
  const engine = read('../lib/macroEngine.ts');
  const persistence = read('../lib/macro/observationPersistence.ts');
  const cache = read('../lib/redisCache.ts');
  assert.match(macroData, /sanitizeMacroSnapshotPermissions/);
  assert.match(macroData, /policyRateProvider === 'FRED'/);
  assert.match(macroData, /purgeFREDStorageArtifacts/);
  assert.match(engine, /macro:snapshot:v4:no-fred/);
  assert.match(engine, /sanitizeMacroSnapshotPermissions\(await loadMacroSnapshot\(\)\)/);
  assert.match(engine, /deleteCachedData\('macro:snapshot:v3'\)/);
  assert.match(persistence, /provider === 'FRED' && !fredStorageAllowed\(\)/);
  assert.match(persistence, /delete\(\)\.eq\('provider', 'FRED'\)/);
  assert.match(cache, /export async function deleteCachedData/);
  assert.match(macroData, /twoYearYieldProvider === 'FRED' \|\| !next\.twoYearYieldProvider/);
  assert.match(macroData, /CUSTOM MACRO PROVIDER/);
  assert.match(persistence, /currency\.twoYearYieldProvider \?\?/);
  assert.match(read('../types/macro.ts'), /twoYearYieldProvider\?: string/);
  assert.match(engine, /xau:fred:\$\{seriesId\}:v1/);
});
test('gold quote parser uses parent-level Swissquote timestamps and Treasury daily history when FRED storage is disabled', () => {
  const gold = read('../lib/macro/goldAndRegimeEngine.ts');
  const treasury = read('../lib/treasuryData.ts');
  assert.ok(gold.includes('raw.ts ?? item.ts'));
  assert.ok(gold.includes('macro:us-treasury-yields-history-v2'));
  assert.ok(gold.includes("requiredDailySeries = ['DFII10', 'T10YIE', 'DGS2', 'DTB3', 'VIXCLS']"));
  assert.ok(gold.includes('evidenceCoveragePct'));
  assert.ok(gold.includes('snapshotTreasury?.history'));
  assert.ok(gold.includes('treasuryObservedLatencyMs'));
  assert.ok(treasury.includes('history: history.slice(0, 260)'));
  assert.ok(treasury.includes("fetchTreasuryRows('daily_treasury_real_yield_curve', ['TC_10YEAR'])"));
});
test('economic calendar never falls back to hardcoded central-bank dates or stale persisted fixtures', () => {
  const macroData = read('../lib/macroData.ts');
  assert.doesNotMatch(macroData, /getCentralBankDecisionsSchedule/);
  assert.match(macroData, /snapshot\.catalysts = \[\]/);
  assert.match(macroData, /calendarSource = 'unavailable'/);
  assert.match(macroData, /calendarCoverageEndMs >= Date\.now\(\) \+ 72 \* 60 \* 60_000/);
  assert.match(macroData, /const persistedCatalysts = calendarVerified \? filterCurrentCatalysts\(parsed\.catalysts\) : \[\]/);
  assert.match(macroData, /calendarSource: calendarVerified \? 'provider' : 'unavailable'/);
});
test('pair scenario probabilities remain uncalibrated until point-in-time backtests exist', () => {
  const dossier = read('../lib/macro/dossierEngine.ts');
  const types = read('../types/macro.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(dossier, /probabilityPct: null/);
  assert.match(types, /probabilityPct: number \| null/);
  assert.match(dashboard, /PROBABILITY NOT CALIBRATED/);
});
test('pair ranking only publishes provider-evidenced candidates and never labels scores as win probabilities', () => {
  const route = read('../app/api/v1/top-pairs/route.ts');
  const board = read('../app/components/PairOpportunityBoard.tsx');
  assert.match(route, /confidence === 'HIGH' \|\| dossier\.confidence === 'MODERATE'/);
  assert.match(route, /Math\.abs\(dossier\.biasScore\) >= 20/);
  assert.match(route, /eventRiskStatus: calendarRisk\.verified \? 'PROVIDER_CALENDAR' : 'UNVERIFIED_CALENDAR'/);
  assert.match(route, /BLOCKED_CALENDAR_UNAVAILABLE/);
  assert.match(route, /eventRiskAuthority: 'MACROLYNC_FORWARD_CALENDAR_PLUS_MT5_NATIVE'/);
  assert.match(route, /G8_PAIRS/);
  assert.match(route, /buildGoldMacroContext/);
  assert.match(route, /not a calibrated win probability/);
  assert.match(board, /NO QUALIFIED MACRO OPPORTUNITIES/);
  assert.match(board, /No historical win probability is claimed/);
});
test('official Treasury daily nominal and TIPS yields work without a paid API key', () => {
  const adapter = read('../lib/treasuryData.ts');
  const macroData = read('../lib/macroData.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.ok(adapter.includes('home.treasury.gov'));
  assert.ok(adapter.includes('daily_treasury_yield_curve'));
  assert.ok(adapter.includes('daily_treasury_real_yield_curve'));
  assert.ok(adapter.includes('BC_2YEAR'));
  assert.ok(adapter.includes('BC_10YEAR'));
  assert.ok(macroData.includes('getTreasuryYieldData'));
  assert.match(dashboard, /US 10Y benchmark/);
  assert.match(dashboard, /10Y TIPS real yield/);
  assert.ok(dashboard.includes('Daily published closing-market estimates'));
});
test('provider telemetry does not treat FRED key presence as data-use approval', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.ok(telemetry.includes("const fredStorageAllowed = process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false'"));
  assert.ok(!telemetry.includes("FRED_DATA_STORAGE_PERMISSION_APPROVED !== 'false' || fredKeyPresent"));
});
test('BLS USD inflation and labour data can use the public no-registration API with a safe cache window', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /const version = apiKey \? 'v2' : 'v1'/);
  assert.match(macroData, /if \(apiKey\) requestBody\.registrationkey = apiKey/);
  assert.match(macroData, /macro:bls-usd-updates-v1/);
  assert.match(macroData, /getBlsUsdUpdates\(process\.env\.BLS_API_KEY\?\.trim\(\)\)/);
});
test('Cboe daily VIX closes populate cross-asset risk telemetry without claiming intraday data', () => {
  const adapter = read('../lib/cboeVix.ts');
  const macroData = read('../lib/macroData.ts');
  const crossAsset = read('../lib/macro/crossAssetEngine.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const goldEngine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.ok(adapter.includes('cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv'));
  assert.ok(adapter.includes('CLOSE'));
  assert.ok(macroData.includes('getCboeVixHistory'));
  assert.ok(crossAsset.includes("isObservationFresh(snapshot.vix.observationDate, 'DAILY')"));
  assert.ok(crossAsset.includes("vixRegime: vixObservation"));
  assert.ok(dashboard.includes('CBOE VIX'));
  assert.ok(dashboard.includes('Not an intraday volatility quote'));
  assert.ok(goldEngine.includes('getCboeVixHistory'));
});
test('provider resilience handles Riksbank single-observation payloads, caches EIA and gates Gemini by default', () => {
  const international = read('../lib/internationalMacro.ts');
  const macroData = read('../lib/macroData.ts');
  const aiBrief = read('../lib/aiBrief.ts');
  assert.ok(international.includes('nested && Array.isArray(nested.observations)'));
  assert.ok(international.includes("typeof item.date === 'string'"));
  assert.ok(macroData.includes("getCachedData('macro:eia-energy-markets-v1'"));
  assert.ok(macroData.includes('AbortSignal.timeout(15_000)'));
  assert.ok(aiBrief.includes("GEMINI_MACRO_BRIEF_ENABLED !== 'true'"));
  assert.ok(aiBrief.includes("'macro:ai-brief:v4'"));
});
test('gold score uses healthy Treasury levels, canonical CBOE VIX and CFTC positioning without a FRED z-score gate', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(engine, /const realYield = drivers\.DFII10\.value/);
  assert.match(engine, /realYield > 2\.25/);
  assert.match(engine, /snapshotVix/);
  assert.match(engine, /cot\.nonCommercialNet/);
  assert.match(engine, /drivers\.twoYearMinusThreeMonthPct !== null/);
  assert.doesNotMatch(engine, /drivers\.DFII10\.zScore65 !== null && drivers\.twoYearMinusThreeMonthPct/);
});
test('EA macro context exposes flat deterministic session, lockout, regime and per-symbol bias fields', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  assert.match(route, /allowedToTrade/);
  assert.match(route, /newsLockoutActive/);
  assert.match(route, /getUtcLiquidityWindow/);
  assert.match(route, /activeLiquidityWindow/);
  assert.match(route, /macroRiskRegime/);
  assert.match(route, /symbolBiases/);
  assert.match(route, /buildGoldMacroContext\(snapshot\)/);
  assert.match(types, /symbols: Record<string, MacroSymbolBias>/);
  assert.match(types, /decisionScope: 'MACRO_GATE_ONLY'/);
});
test('private desk layout removes duplicated page footer and floating retail support widget', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const shell = read('../components/PlatformShell.tsx');
  const footer = read('../components/PlatformFooter.tsx');
  assert.doesNotMatch(dashboard, /macro-footer|<footer/);
  assert.equal((shell.match(/<PlatformFooter \/>/g) ?? []).length, 1);
  assert.doesNotMatch(shell, /WhatsAppSupportButton/);
  assert.doesNotMatch(footer, /wa\.me|WhatsApp Desk/);
  assert.ok(dashboard.indexOf('<EABridgeDiagnostics />') < dashboard.indexOf('id="health"'));
});
test('public FairEconomy calendar health requires recent retrieval and verified forward coverage', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /getCachedData\('macro:calendar:faireconomy:v2', getFairEconomyCatalysts, 10_800\)/);
  assert.match(macroData, /calendarRetrievedAtUtc/);
  assert.match(macroData, /calendarCoverageEndUtc/);
  assert.match(telemetry, /isForwardCalendarVerified\(snapshot\)/);
  assert.match(telemetry, /calendarLatencyKey/);
  assert.match(telemetry, /calendarActive = isForwardCalendarVerified\(snapshot\)/);
  assert.match(telemetry, /lastSuccessfulSyncUtc: calendarActive \? snapshot\.calendarRetrievedAtUtc/);
});
test('manual journal and calculator workflows are retired while the macro currency matrix remains', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.doesNotMatch(desk, /exportJournal|calculatorInputsValid|LIVE RISK CALCULATOR|desk-position-sizing/);
  assert.match(desk, /A \/ UNIFIED CURRENCY MATRIX/);
  const diagnostics = read('../app/components/EABridgeDiagnostics.tsx');
  assert.match(diagnostics, /ZONE 4/);
  assert.match(diagnostics, /MacroLyncBridge\.mqh/);
});
test('Force Sync refreshes the macro snapshot, gold context, BBO and spot reference inputs', () => {
  const snapshotRoute = read('../app/api/macro/snapshot/route.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(snapshotRoute, /new URL\(request\.url\)\.searchParams\.get\('force'\) === 'true'/);
  assert.match(snapshotRoute, /getMacroSnapshot\(forceRefresh\)/);
  assert.match(desk, /api\/macro\/snapshot\?force=true/);
  assert.match(desk, /api\/macro\/gold-context/);
  assert.match(desk, /onSnapshotChange\(freshSnapshot\)/);
  assert.match(desk, /goldResult\.value\.ok/);
  assert.match(desk, /onGoldContextChange\(freshGold as GoldMacroContext\)/);
});
test('intraday signal engine enforces macro threshold, trend quality, live sessions, shield gates and ATR-calibrated levels', () => {
  const engine = read('../lib/quant/intradaySignalEngine.ts');
  const route = read('../app/api/v1/intraday-signals/route.ts');
  assert.match(engine, /isGold \? 20 : 25/);
  assert.match(engine, /isGold \? -20 : -25/);
  assert.match(engine, /calculateKaufmanEfficiencyRatio\(closes, 14\)/);
  assert.match(engine, /estimateHurstExponent/);
  assert.match(engine, /hurst <= 0\.52/);
  assert.match(engine, /MEAN_REVERSION_ONLY/);
  assert.match(engine, /zScoreZone/);
  assert.match(engine, /adrUsedPct >= 85/);
  assert.match(engine, /ker < 0\.30/);
  assert.match(engine, /const stopAtrMultiple = finite\(input\.vix\) && input\.vix >= 25 \? 1\.5 : 1\.35/);
  assert.match(engine, /riskDistance \* 2/);
  assert.match(engine, /riskDistance \* 3/);
  assert.match(engine, /VIX_BLACK_SWAN_LOCKOUT/);
  assert.match(engine, /input\.marketShield && !input\.marketShield\.marketConditionsClear/);
  assert.match(engine, /marketRiskCeilingPct/);
  assert.match(route, /evaluateMarketRiskShield/);
  assert.match(route, /intradayRangeAtrMultiple/);
  assert.match(route, /cotPercentiles/);
  assert.match(engine, /MACRO_SCORE_BELOW_\$\{isGold \? 20 : 25\}_THRESHOLD/);
  assert.match(engine, /sessionTimeZone = session === 'LONDON'/);
  assert.match(engine, /SPREAD_BLOWOUT_BLOCK/);
  assert.match(engine, /SPREAD_BASELINE_UNAVAILABLE/);
  assert.match(engine, /CALENDAR_UNVERIFIED/);
  assert.match(engine, /TIER_ONE_EVENT_LOCKOUT/);
  assert.match(route, /isForwardCalendarVerified\(snapshot, now\.getTime\(\)\)/);
  assert.match(engine, /America\/New_York/);
  assert.match(route, /classifyWATSession/);
  assert.match(engine, /INTRADAY_CANDLES_STALE/);
});
test('Sovereign Shield fails closed when VIX evidence is missing or invalid', () => {
  const shield = read('../lib/quant/sovereignShield.ts');
  const deskTypes = read('../types/desk.ts');
  assert.match(shield, /!vixAvailable \? 'DATA_UNAVAILABLE'/);
  assert.match(shield, /status === 'DATA_UNAVAILABLE'/);
  assert.match(shield, /!vixAvailable\) reasons\.push\('VIX_UNAVAILABLE'\)/);
  assert.match(shield, /vix >= 28/);
  assert.match(shield, /vix >= 20/);
  assert.match(deskTypes, /'DATA_UNAVAILABLE'/);
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  const xauContext = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(macroContext, /drivers\.VIXCLS\.state === 'HEALTHY' \? goldContext\.drivers\.VIXCLS\.value : null/);
  assert.match(xauContext, /drivers\.VIXCLS\.state === 'HEALTHY' \? context\.drivers\.VIXCLS\.value : null/);
});
test('intraday candle adapter rejects malformed OHLC ranges and invalid timestamps', () => {
  const route = read('../app/api/v1/intraday-candles/route.ts');
  assert.match(route, /high! < Math\.max\(open!, close!\)/);
  assert.match(route, /low! > Math\.min\(open!, close!\)/);
  assert.match(route, /Number\.isFinite\(epochSeconds\)/);
  assert.match(route, /bars\.sort\(\(left, right\)/);
});
test('broker trade history derives outcomes only from reconciled MT5 deals, without synthetic journal context', () => {
  const accounts = read('../app/accounts/page.tsx');
  assert.match(accounts, /const netDeal = \(deal: Deal\) =>\s*Number\(deal\.profit\) \+ Number\(deal\.commission\) \+ Number\(deal\.swap\) \+ Number\(deal\.fee\)/);
  assert.match(accounts, /selectedDeals\.forEach\(\(deal\) =>/);
  assert.match(accounts, /if \(!deal\.position_id\) return/);
  assert.match(accounts, /items\.some\(\(deal\) => deal\.entry_type === 'IN'\)/);
  assert.match(accounts, /items\.some\(closesPosition\)/);
  assert.match(accounts, /net: items\.reduce\(\(sum, deal\) => sum \+ netDeal\(deal\), 0\)/);
  assert.doesNotMatch(accounts, /riskPct|rMultiple|macroBiasScore|hurstRegime|vixLevel/);
});
test('account history attribution uses the broker-recorded position instrument and direction', () => {
  const accounts = read('../app/accounts/page.tsx');
  assert.match(accounts, /symbol: entry\.symbol/);
  assert.match(accounts, /side: entry\.side/);
  assert.match(accounts, /positionId/);
  assert.doesNotMatch(accounts, /generatePairDossier|journalSymbol|calculator/i);
});
test('intraday candle adapter exposes real OHLCV with explicit freshness and no synthetic fallback', () => {
  const route = read('../app/api/v1/intraday-candles/route.ts');
  assert.match(route, /query1\.finance\.yahoo\.com\/v8\/finance\/chart/);
  assert.match(route, /loadBars\(symbol, '5m', '5d'\)/);
  assert.match(route, /loadBars\(symbol, '1d', '1mo'\)/);
  assert.match(route, /status: fresh && intraday\.length >= 60/);
  assert.match(route, /intradayBars: \[\], dailyBars: \[\]/);
  assert.doesNotMatch(route, /Math\.random|synthetic|fallbackBars/);
});
test('authenticated EA macro context includes intraday signals and MQL5 read-only getters', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  const bridge = read('../public/MacroLyncBridge.mqh');
  assert.match(route, /api\/v1\/intraday-signals/);
  assert.match(route, /signals: intradaySignals/);
  assert.match(types, /signals: IntradaySignal\[\]/);
  assert.match(bridge, /GetSignalState/);
  assert.match(bridge, /GetSignalDirection/);
  assert.match(bridge, /GetRecommendedSL/);
  assert.match(bridge, /safe_to_trade = false/);
});
test('desk exposes macro-aligned intraday signals as research context without calculator or order execution', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const signals = read('../app/api/v1/intraday-signals/route.ts');
  assert.match(desk, /INTRADAY RESEARCH · NO EXECUTION AUTHORITY/);
  assert.match(desk, /intradaySignals\.map/);
  assert.match(desk, /Research context only/);
  assert.match(desk, /REFRESH SIGNALS/);
  assert.match(signals, /executionAuthority: 'RESEARCH_ONLY_NO_EXECUTION_APPROVAL'/);
  assert.doesNotMatch(desk, /LOAD INTO CALCULATOR|setSl\(|setTp\(|OrderSend/);
});
test('provider health includes real EIA and Treasury observation dates and BIS-backed World Bank standby', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const types = read('../types/macro.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(telemetry, /snapshot\.energyMarkets\?\.wti\.observationDate/);
  assert.match(telemetry, /snapshot\.usTreasury\?\.observationDate/);
  assert.match(telemetry, /bis\.status === 'HEALTHY'/);
  assert.match(telemetry, /status: 'STANDBY'/);
  assert.match(telemetry, /eur\?\.policyRateProvider === 'ECB'/);
  assert.match(types, /'STANDBY'/);
  assert.match(dashboard, /STANDBY • BIS ACTIVE/);
  assert.match(dashboard, /const eiaFresh = Boolean\(snapshot\.energyMarkets/);
  assert.match(dashboard, /eiaFresh \? snapshot\.energyMarkets\?\.wti\.valueUsdPerBarrel/);
  assert.match(dashboard, /stale: Boolean\(snapshot\.energyMarkets && !eiaFresh\)/);
  assert.match(dashboard, /snapshot\.usTreasury\?\.freshness === 'STALE'/);
});
test('spread blowout protection requires measured same-session Redis history and never substitutes configured references', () => {
  const baseline = read('../lib/quant/spreadBaseline.ts');
  const route = read('../app/api/v1/intraday-signals/route.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(baseline, /redis\.lpush/);
  assert.match(baseline, /redis\.lrange/);
  assert.doesNotMatch(baseline, /REFERENCE_SPREADS|CONFIGURED_REFERENCE|0\.00018|0\.00022|0\.020|0\.85/);
  assert.match(baseline, /values\.length < 20/);
  assert.match(baseline, /spread \/ medianSpread/);
  assert.match(route, /recordAndEvaluateSpreadBaseline/);
  assert.match(route, /quote\?\.freshness === 'LIVE' \? quote\.spread : null/);
  assert.match(route, /evaluateMarketRiskShield/);
  assert.match(route, /intradayRangeAtrMultiple/);
  assert.match(route, /cotPercentiles/);
  assert.match(route, /spreadMultipleOfBaseline: baseline\.multiple/);
  assert.match(desk, /Spread guard:/);
  assert.match(desk, /XAUUSD ±20 directional threshold/);
  assert.match(desk, /goldResult\.value\.ok/);
  assert.match(desk, /activeSatelliteSymbol/);
});
test('all distributable MacroLync MT5 bridge copies share one authenticated read-only contract', () => {
  const canonicalBridge = read('../public/MacroLyncBridge.mqh');
  assert.equal(read('../mql5/MacroLyncBridge.mqh'), canonicalBridge);
  assert.equal(read('../public/mql5/MacroLyncBridge.mqh'), canonicalBridge);
  assert.match(canonicalBridge, /x-macro-key/);
  assert.match(canonicalBridge, /safe_to_trade = false/);
  assert.doesNotMatch(canonicalBridge, /OrderSend|PositionModify|PositionClose/);
});
test('institutional technical confluence exposes Hurst, Gaussian Z-score and ADR/liquidity metrics with fail-closed gates', () => {
  const engine = read('../lib/quant/intradaySignalEngine.ts');
  const confluence = read('../lib/quant/technicalConfluence.ts');
  assert.match(engine, /estimateHurstExponent\(closes\)/);
  assert.match(engine, /hurst <= 0\.52/);
  assert.match(engine, /MEAN_REVERSION_ONLY/);
  assert.match(engine, /zScoreZone/);
  assert.match(engine, /Math\.abs\(zScore\) > 2\.5/);
  assert.match(engine, /adrUsedPct >= 85/);
  assert.match(engine, /asianRangeHigh/);
  assert.match(engine, /pdh: priorDay\?\.high/);
  assert.match(confluence, /zScore20/);
  assert.match(confluence, /value > 0\.52/);
});
test('macro context exposes zero-ambiguity executive desk fields and bridge parses them fail-closed', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  const bridge = read('../public/MacroLyncBridge.mqh');
  assert.match(route, /deskStatus/);
  assert.match(route, /maxRiskPct/);
  assert.match(route, /activeSessionWat/);
  assert.match(route, /deskLockoutReason/);
  for (const field of ['zScore','hurstExponent','ker','adrUsedPct','pdh','pdl','entryPrice','stopLoss','takeProfit1','takeProfit2']) {
    assert.match(route, new RegExp(field));
    assert.match(types, new RegExp(field));
  }
  for (const field of ['z_score','hurst_exponent','ker','adr_used_pct','pdh','pdl','entry_price','stop_loss','take_profit1','take_profit2']) assert.match(bridge, new RegExp(field));
  assert.match(bridge, /ML_JsonScalar\(selected_signal_json, "hurst"\)/);
  assert.match(bridge, /context\.desk_status == "LOCKOUT" && context\.max_risk_pct != 0\.0/);
  assert.match(bridge, /context\.allowed_to_trade = false/);
});
test('London uses fixed WAT hours and New York follows its DST-aware local session', async () => {
  const engine = read('../lib/quant/intradaySignalEngine.ts');
  const route = read('../app/api/v1/macro-context/route.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  const sessions = await import('../lib/marketSessions.ts');
  const macroSessions = await import('../lib/macro/convictionEngine.ts');
  assert.match(engine, /getUtcLiquidityWindow/);
  assert.match(route, /getUtcLiquidityWindow/);
  assert.match(desk, /getActiveMarketSession/);
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T07:00:00Z')), 'LONDON');
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T11:29:00Z')), 'LONDON');
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T11:30:00Z')), 'CLOSED');
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T12:00:00Z')), 'NEW_YORK');
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T16:29:00Z')), 'NEW_YORK');
  assert.equal(macroSessions.getUtcLiquidityWindow(new Date('2026-01-12T16:30:00Z')), 'CLOSED');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T13:30:00Z')), 'NEW_YORK');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-07-13T12:30:00Z')), 'NEW_YORK');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T12:30:00Z')), 'CLOSED');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T08:30:00Z')), 'LONDON');
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-10T21:30:00Z')), true);
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-12T20:30:00Z')), true);
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-12T21:30:00Z')), false);
  assert.match(sessions.getNextMarketSessionOpenUtc.toString(), /America\/New_York/);
  assert.match(desk, /EXECUTIVE DESK COMMAND/);
  assert.match(desk, /BROKER GOVERNANCE \/ MARKET DATA NOT VERIFIED/);
  assert.match(desk, /NOT CONNECTED \/ NOT VERIFIED/);
});
test('desk quote grid always reserves a fourth satellite slot and labels core instruments explicitly', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(desk, /const activeSatelliteSymbol = satelliteSymbol/);
  assert.match(desk, /CORE #1 · EURUSD/);
  assert.match(desk, /CORE #3 · XAUUSD/);
  assert.match(desk, /CORE #4 · USDJPY/);
  assert.match(desk, /SATELLITE · /);
  assert.match(desk, /const displaySymbols = activeSatelliteSymbol \? \[\.\.\.symbols, activeSatelliteSymbol\] : symbols/);
});
test('Gold real-yield driver prefers the same canonical Treasury snapshot vintage as cross-asset telemetry', () => {
  const gold = read('../lib/macro/goldAndRegimeEngine.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.match(gold, /const treasuryHistory = snapshotTreasury\?\.history\?\.length/);
  assert.match(gold, /const treasuryRetrievedAtUtc = snapshotTreasury\?\.retrievedAtUtc/);
  assert.match(telemetry, /snapshot\.usTreasury\?\.retrievedAtUtc/);
  assert.match(telemetry, /isForwardCalendarVerified\(snapshot\)/);
});
test('XAUUSD Fundamental Pair Dossier routes to the dedicated Gold liquidity and real-yield engine', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(dashboard, /pair === 'XAUUSD' \? \(/);
  assert.match(dashboard, /goldContext\?\.goldBiasScore/);
  assert.match(dashboard, /goldContext\?\.liquidityRegime/);
  assert.match(dashboard, /10Y TIPS REAL YIELD/);
  assert.match(dashboard, /2Y-3M CURVE SPREAD/);
  assert.match(dashboard, /CBOE VIX \/ HY OAS/);
  assert.match(dashboard, /COMEX Gold non-commercial net long at/);
  const goldDossierBranch = dashboard.slice(dashboard.indexOf("pair === 'XAUUSD'"), dashboard.indexOf(') : (', dashboard.indexOf("pair === 'XAUUSD'")));
  assert.doesNotMatch(goldDossierBranch, /POLICY DIFF|REAL YIELD DIFF|2Y YIELD SPREAD/);
});
test('production desk uses authenticated broker account data and contains no manual risk calculator', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const accounts = read('../app/accounts/page.tsx');
  assert.match(desk, /accountReadToken/);
  assert.match(desk, /accountKey/);
  assert.match(desk, /accountMode/);
  assert.match(desk, /PUBLIC REFERENCE BBO · NOT BROKER/);
  assert.match(desk, /BROKER-VERIFIED MT5 QUOTES/);
  assert.match(desk, /No manual journal, risk calculator, lot-size estimate or daily trade quota/);
  assert.doesNotMatch(desk, /ticketBalance|manualClosedTradesPnl|currentManualEquity|LIVE RISK CALCULATOR|desk-position-sizing/);
  assert.match(accounts, /selected\.equity/);
  assert.match(accounts, /account_mode/);
  assert.match(accounts, /Closed broker trade history/);
  assert.doesNotMatch(accounts, /ManualTrade|profitSweeps|manualTrades/);
  const validationEngine = read('../lib/quant/monteCarloEngine.ts');
  const validationPage = read('../app/validation/page.tsx');
  assert.doesNotMatch(validationEngine, /initialBalance = 10_000|volume: 0\.1|profit \/ 50|net \/ 100|99\.9/);
  assert.match(validationPage, /No qualifying chronological sample/);
  assert.match(validationPage, /Load linked REAL MT5 history/);
  assert.match(validationPage, /startingBalance === null/);
});

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function collectProductionSourceFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((entry) => {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) return collectProductionSourceFiles(fullPath);
    return /\.(?:ts|tsx|js|jsx)$/.test(entry) ? [fullPath] : [];
  });
}
test('repository-wide static audit rejects default non-zero balances, seeded trades and mock prices', () => {
  const roots = ['app', 'components', 'lib', 'hooks', 'store', 'types'];
  const files = roots.flatMap((root) => collectProductionSourceFiles(join(repositoryRoot, root)));
  const source = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.ok(files.length > 0, 'production source directories must be scanned');
  assert.doesNotMatch(source, /\b(?:accountBalance|accountEquity|ticketBalance|startingBalance|initialBalance)\s*(?::\s*number(?:\s*\|\s*null)?\s*)?=\s*\d+(?:\.\d+)?/);
  assert.doesNotMatch(source, /\b(?:accountBalance|accountEquity|startingBalance|initialBalance)\s*:\s*\d+(?:\.\d+)?/);
  assert.doesNotMatch(source, /\b(?:accountBalance|accountEquity|ticketBalance|startingBalance|initialBalance)\s*=\s*useState(?:<[^>]+>)?\(\s*\d/);
  assert.doesNotMatch(source, /\b(?:sample|demo|mock)(?:Trades|Positions|Journal|Portfolio)\s*=\s*\[\s*\{/i);
  assert.doesNotMatch(source, /\b(?:mock|demo|fake)(?:Price|Bid|Ask|Quote)\s*[:=]\s*\d/i);
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(desk, /accountReadToken/);
  assert.match(desk, /accountKey/);
  assert.doesNotMatch(desk, /ticketBalance|manualClosedTradesPnl|currentManualEquity|ManualTrade/);
});

test('research objectives have no daily trade-count quota and PIT provenance gates EA approval', () => {
  const objectives = read('../lib/quant/researchObjectives.ts');
  const shield = read('../lib/quant/sovereignShield.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  assert.match(objectives, /dailyTradeQuota: null/);
  assert.doesNotMatch(shield, /MAX_TRADES_PER_DAY|tradesToday! >=/);
  assert.match(shield, /MAX_LOSSES_PER_DAY/);
  assert.match(heartbeat, /pointInTimeIntegrity\.status !== 'VERIFIED'/);
  assert.match(macroContext, /pointInTimeIntegrity\.status === 'VERIFIED'/);
});

test('MT5 account publisher transports broker quotes, closed M5/D1 bars and account governance telemetry', () => {
  const publisher = read('../public/MacroLyncAccountPublisher.mq5');
  const accountSync = read('../app/api/v1/account-sync/route.ts');
  assert.match(publisher, /InpSyncIntervalSeconds = 15/);
  assert.match(publisher, /BuildQuotes\(\)/);
  assert.match(publisher, /PERIOD_M5/);
  assert.match(publisher, /PERIOD_D1/);
  assert.match(publisher, /isClosed\\":true/);
  assert.match(publisher, /dailyStatsTimeBasis/);
  assert.match(publisher, /BuildDailyClosedStats/);
  assert.match(publisher, /openCurrencyLegs/);
  assert.match(publisher, /BROKER_SERVER_CURRENT_OFFSET/);
  assert.match(accountSync, /recordMT5Heartbeat/);
  assert.match(accountSync, /macrolinc_market_quotes/);
  assert.match(accountSync, /macrolinc_market_candles/);
  assert.match(accountSync, /ageMs > 30_000/);
  assert.match(accountSync, /candle\.isClosed !== true/);
  assert.match(accountSync, /dailyStatsTimeBasis === 'BROKER_SERVER_DAY'/);
  assert.doesNotMatch(publisher, /OrderSend|CTrade|PositionClose/);
});

test('account-specific market routes require the private read token and fail closed on demo or stale feeds', () => {
  const helper = read('../lib/mt5AccountMarketData.ts');
  const quotes = read('../app/api/v1/live-quotes/route.ts');
  const candles = read('../app/api/v1/intraday-candles/route.ts');
  assert.match(helper, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(helper, /timingSafeEqual/);
  assert.match(quotes, /isAuthorizedMt5AccountRead\(request\)/);
  assert.match(quotes, /account\.account_mode === 'REAL'/);
  assert.match(quotes, /required = \['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'\]/);
  assert.match(quotes, /executionGrade: false/);
  assert.match(candles, /intradayBars\.length >= 60 && dailyBars\.length >= 15/);
  assert.match(candles, /intradayAgeMs <= 10 \* 60_000/);
  assert.match(candles, /dailyAgeMs <= 2 \* 86_400_000/);
  assert.match(candles, /timeBasis/);
});

test('desk consumes the selected private MT5 account and labels public reference data honestly', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const accounts = read('../app/accounts/page.tsx');
  const quotes = read('../app/api/v1/live-quotes/route.ts');
  assert.match(desk, /macrolinc-account-read-token/);
  assert.match(desk, /macrolinc-selected-account-key/);
  assert.match(desk, /accountKey/);
  assert.match(desk, /PUBLIC REFERENCE BBO · NOT BROKER/);
  assert.match(desk, /BROKER-VERIFIED MT5 QUOTES/);
  assert.match(accounts, /macrolinc-selected-account-key/);
  assert.match(quotes, /Swissquote public BBO reference feed/);
  assert.match(quotes, /executionGrade: false/);
});


test('MT5 accounts page is a read-only broker ledger with no manual trade journal or profit-sweep template', () => {
  const page = read('../app/accounts/page.tsx');
  const accountSync = read('../app/api/v1/account-sync/route.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  assert.match(page, /closed broker trade history/i);
  assert.match(page, /deal_time_server/);
  assert.match(page, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(page, /BROKER DATA VERIFIED/);
  assert.doesNotMatch(page, /manualTrades|profitSweeps|handleAddManualTrade|handleAddSweep|circuitBreakerTripped|tradesToday\.length/);
  assert.match(accountSync, /snapshot\.account_mode === 'REAL'/);
  assert.match(heartbeat, /linkedAccount\.account_mode !== 'REAL'/);
});


test('validation engine requires chronological three-fold out-of-sample evidence and genuine R multiples', () => {
  const engine = read('../lib/quant/monteCarloEngine.ts');
  assert.match(engine, /minimumOutOfSampleTrades = RESEARCH_OBJECTIVES\.minimumOutOfSampleTrades/);
  assert.match(engine, /minimumWalkForwardFolds = RESEARCH_OBJECTIVES\.minimumWalkForwardFolds/);
  assert.match(engine, /chronologicalDataVerified/);
  assert.match(engine, /winRateWilson95LowerPct/);
  assert.match(engine, /realizedRewardRisk/);
  assert.match(engine, /averagePayoffRatio/);
  assert.match(engine, /outOfSample\.expectancyR !== null/);
  assert.doesNotMatch(engine, /trades\.length >= 20/);
  assert.doesNotMatch(engine, /Math\.random/);
  assert.match(engine, /CIRCULAR_BLOCK/);
  assert.match(engine, /deterministicSeed/);
  assert.match(engine, /initialStopLoss/);
  assert.match(engine, /initialRiskAmountIndex/);
  assert.match(engine, /netResult \/ initialRiskAmount/);
  assert.doesNotMatch(engine, /rewardDistance \/ riskDistance/);
});

test('validation workspace uses linked real MT5 history or imported reports, never the retired manual ledger', () => {
  const page = read('../app/validation/page.tsx');
  assert.match(page, /Load linked REAL MT5 history/);
  assert.match(page, /MT5_BACKTEST_CSV/);
  assert.match(page, /account_mode !== 'REAL'/);
  assert.match(page, /Entry cash-risk amount is not included in deal history/);
  assert.match(page, /ROBUST CANDIDATE · NOT APPROVED/);
  assert.doesNotMatch(page, /fidulync-manual-trades-history-v1|Load From Verified Manual Ledger|manualLedger|profitSweeps/);
});


test('missing macro differentials and positioning are null, never zero-valued substitutes', () => {
  const dossier = read('../lib/macro/dossierEngine.ts');
  const types = read('../types/macro.ts');
  assert.match(dossier, /policyDiffBps = essentialEvidenceVerified[\s\S]*: null/);
  assert.match(dossier, /realPolicyRateDiffBps = essentialEvidenceVerified[\s\S]*: null/);
  assert.match(dossier, /cotPercentileDiff = baseCot && quoteCot[\s\S]*: null/);
  assert.match(types, /policyDiffBps: number \| null/);
  assert.match(types, /realPolicyRateDiffBps: number \| null/);
  assert.match(types, /cotPercentileDiff: number \| null/);
});


test('MT5 Account Link validates the dedicated read token and exposes live heartbeat telemetry', () => {
  const statusRoute = read('../app/api/v1/mt5-status/route.ts');
  const accountsPage = read('../app/accounts/page.tsx');
  assert.match(statusRoute, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(statusRoute, /timingSafeEqual/);
  assert.match(statusRoute, /tokenAuthStatus: 'VERIFIED'/);
  assert.match(statusRoute, /lastHeartbeatUtc/);
  assert.match(statusRoute, /heartbeatAgeSeconds/);
  assert.match(statusRoute, /accountEquity/);
  assert.match(statusRoute, /accountBalance/);
  assert.match(statusRoute, /liveSpread/);
  assert.match(statusRoute, /dailyTradeCount/);
  assert.match(statusRoute, /dailyLossCount/);
  assert.match(statusRoute, /dailyLossLimit: 2/);
  assert.match(accountsPage, /token\.trim\(\)\.length < 32/);
  assert.match(accountsPage, /disabled=\{token\.trim\(\)\.length < 32/);
  assert.match(accountsPage, /fetch\('\/api\/v1\/mt5-status'/);
  assert.match(accountsPage, /Token Auth Status|TOKEN AUTH STATUS/);
  assert.match(accountsPage, /href="\/"[^>]*>\s*Return to Desk/);
});

test('macro data freshness follows quarterly, monthly, weekly and daily release cadence', () => {
  const freshness = read('../lib/macro/freshness.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(freshness, /QUARTERLY: 105/);
  assert.match(freshness, /MONTHLY: 45/);
  assert.match(freshness, /WEEKLY: 10/);
  assert.match(freshness, /elapsedBusinessDays/);
  assert.match(telemetry, /gdpPeriodFresh/);
  assert.match(telemetry, /105 \* 86_400_000/);
  assert.match(telemetry, /isFresh\(usd\?\.inflationObservationDate, 45\)/);
  assert.match(telemetry, /isFresh\(item\.reportDate, 10\)/);
  assert.match(dashboard, /age <= 105 \* 86_400_000/);
  assert.match(telemetry, /latencyMs: latency\('BEA'\)/);
  assert.match(telemetry, /calendarLatency/);
  assert.match(read('../lib/macroData.ts'), /CES0000000001/);
  assert.match(read('../lib/macroData.ts'), /nonfarmPayrollsObservationDate/);
  assert.match(telemetry, /nonfarmPayrollsObservationDate, 45/);
});

test('eight-currency conviction never fabricates missing sovereign yields or forward policy paths', () => {
  const engine = read('../lib/macro/convictionEngine.ts');
  const context = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/macro.ts');
  assert.match(engine, /CORE_CURRENCIES = \['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD'\]/);
  assert.match(engine, /FRESH_PROVIDER_2Y_YIELD_MISSING/);
  assert.match(engine, /FRESH_PROVIDER_10Y_YIELD_MISSING/);
  assert.match(engine, /FRESH_PROVIDER_FORWARD_POLICY_PATH_MISSING/);
  assert.match(engine, /crowdedPosition \? 0\.5 : 1/);
  assert.match(engine, /vix\.value >= 28/);
  assert.match(engine, /vix\.value >= 20/);
  assert.match(engine, /macroConvictionScore/);
  assert.match(engine, /getUtcLiquidityWindow/);
  assert.match(context, /macroConvictionScore: macroConviction\.macroConvictionScore/);
  assert.match(context, /regimeAlignment: macroConviction\.regimeAlignment/);
  assert.match(context, /macroConviction\.thresholdMet/);
  assert.match(types, /tenYearYield\?: number/);
  assert.match(types, /forwardPolicyRate\?: number/);
});

test('VIX risk governance uses 1x below 20, half risk from 20 to below 28, and lockout from 28', () => {
  const shield = read('../lib/quant/sovereignShield.ts');
  const conviction = read('../lib/macro/convictionEngine.ts');
  assert.match(shield, /vix >= 28/);
  assert.match(shield, /vix >= 20/);
  assert.match(conviction, /if \(vix\.value >= 28\) return 0/);
  assert.match(conviction, /if \(vix\.value >= 20\) return 0\.5/);
  assert.match(conviction, /return 1/);
});
