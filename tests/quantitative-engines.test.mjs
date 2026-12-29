import test from 'node:test';
import { evaluateMarketShift } from '../lib/quant/suddenMarketShift.ts';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const validation = read('../lib/macro/validationEngine.ts');
const dossier = read('../lib/macro/dossierEngine.ts');
const crossAsset = read('../lib/macro/crossAssetEngine.ts');
const eaAdapter = read('../mql5/MacroLyncEAAdapter.mqh');
const eaIntegrationGuide = read('../docs/EA_NEUTRAL_MACROLYNC_INTEGRATION.md');
const profiles = read('../lib/macro/countryProfiles.ts');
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
  assert.match(dossier, /isFreshByCadence/);
  assert.match(dossier, /policyDiffBps = essentialEvidenceVerified/);
  assert.match(dossier, /getFreshCotPosition\(snapshot, isGold \? 'GOLD' : base\)/);
  assert.match(dossier, /getFreshCotPosition\(snapshot, quote\)/);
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
test('G8 relative value requires fresh policy and inflation evidence and verifies optional yields and CFTC positioning', () => {
  const conviction = read('../lib/macro/macroConviction.ts');
  assert.match(conviction, /twoYearYieldSource === 'provider'/);
  assert.match(conviction, /tenYearYieldSource === 'provider'/);
  assert.match(conviction, /policyRateSource === 'provider'/);
  assert.match(conviction, /inflationSource === 'provider'/);
  assert.doesNotMatch(conviction, /forwardPolicyRateSource/);
  assert.match(conviction, /getFreshCotPosition\(snapshot, market, nowTimestamp\)/);
  assert.match(read('../lib/macro/cotStatistics.ts'), /sampleSize < 52/);
  assert.match(conviction, /XAU: 'GOLD'/);
  assert.match(conviction, /baseCotRequired = Boolean\(COT_MARKET\[base\]\)/);
  assert.match(conviction, /PAIR_COT_PERCENTILE_CROWDING_INPUT_UNAVAILABLE/);
  assert.match(conviction, /const baseCotRequired = Boolean\(COT_MARKET\[base\]\)/);
  assert.match(conviction, /INSUFFICIENT_EVIDENCE/);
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
  const bankOfCanadaHealth = read('../lib/macro/bankOfCanadaHealth.ts');
  assert.match(telemetry, /policyRateProvider === 'ECB'/);
  assert.match(telemetry, /inflationProvider === 'World Bank'/);
  assert.match(telemetry, /getBankOfCanadaHealth\(cad, nowTimestamp\)/);
  assert.match(bankOfCanadaHealth, /policyRateProvider === 'Bank of Canada'/);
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
  assert.match(persistence, /observation_date: period/);
  assert.match(persistence, /fetched_at_utc: retrievedAt/);
  assert.match(persistence, /cadence: ObservationRow\['cadence'\]/);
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
test('complete G10 status uses release-cadence-aware provider observations', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /isFreshByCadence\(currency\.policyRateObservationDate, 'POLICY'\)/);
  assert.match(macroData, /isFreshInflationObservation\(currency\.inflationObservationDate, currency\.inflationProvider\)/);
});
test('BIS monthly CPI adapter maps Sweden and Norway when official observations exist', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /SE: 'SEK', NO: 'NOK'/);
  assert.match(macroData, /WS_LONG_CPI/);
});
test('cron provenance distinguishes live macro data from a reference-only economic calendar', () => {
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.match(cron, /LIVE_MACRO_CALENDAR_UNAVAILABLE/);
  assert.match(cron, /auditMacroFreshness\(snapshot\)/);
  assert.match(cron, /persistMacroObservations\(snapshot\)/);
  assert.match(cron, /macroContextSchemaVersion: MACRO_CONTEXT_V1_SCHEMA_VERSION/);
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
  assert.match(macroData, /Promise\.allSettled\(\[/);
  assert.match(macroData, /freshness: isFreshByCadence\(result\.value\.period, 'WEEKLY'\)/);
  assert.match(macroData, /observationDate: result\.value\.period/);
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
  assert.match(cftc, /getCachedData\('macro:cftc-cot-v4'/);
  assert.match(cftc, /AbortSignal\.timeout\(20_000\)/);
  assert.match(cftc, /6 \* 60 \* 60/);
  assert.match(cftc, /reportDate: latest\.date\.slice\(0, 10\)/);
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
test('Frankfurter daily ECB reference rates remain separate from any market quote feed', () => {
  const macroData = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  assert.match(macroData, /async function getFrankfurterRates/);
  assert.match(macroData, /snapshot\.ecbRates = frankfurterResult\.value\.rates/);
  assert.match(types, /ecbRates\?: Record<string, number>/);
  assert.match(types, /ecbRatesObservationDate\?: string/);
  assert.match(macroData, /observationDate: payload\.date/);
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
test('public ShowMyTrades calendar is no-key, high/medium-impact, and records verified source provenance', () => {
  const macroData = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  assert.match(macroData, /getShowMyTradesCatalysts\(\)/);
  assert.match(macroData, /https:\/\/showmytrades\.com\/api\/public\/calendar\/v1/);
  assert.doesNotMatch(macroData, /getFairEconomyCatalysts|ff_calendar_nextweek\.json/);
  assert.match(macroData, /ShowMyTrades calendar clock, freshness, or forward coverage failed verification/);
  assert.match(macroData, /if \(!response\.ok\)\s*throw new Error/);
  assert.match(macroData, /if \(!isRecord\(payload\) \|\| !Array\.isArray\(payload\.events\)/);
  assert.doesNotMatch(macroData, /candidate\.events\.length > 0/);
  assert.match(macroData, /coverageEnd >= Date\.now\(\) \+ 72 \* 60 \* 60_000/);
  assert.match(macroData, /coverageCurrencies: \['USD', 'EUR', 'JPY', 'GBP', 'CHF'\]/);
  assert.doesNotMatch(macroData, /if \(!response\.ok\) return \[\]/);
  assert.match(macroData, /const impactText = typeof item\.impact === 'string' \? item\.impact\.toLowerCase\(\) : '';[\s\S]*?if \(impactText !== 'high' && impactText !== 'medium'\) return \[\];[\s\S]*?impact: impactText === 'high' \? 'High' : 'Medium',/);
  assert.match(macroData, /\['US', 'EU', 'UK', 'JP', 'AU', 'CH', 'CA', 'NZ', 'SE', 'NO', 'CN'\]\.includes\(event\.region\)/);
  assert.match(macroData, /snapshot\.calendarProvider = selectedCalendar\.provider/);
  assert.match(macroData, /snapshot\.calendarRetrievedAtUtc = selectedCalendar\.retrievedAtUtc/);
  assert.match(macroData, /snapshot\.calendarCoverageEndUtc = selectedCalendar\.coverageEndUtc/);
  assert.match(types, /calendarProvider\?: 'FAIRECONOMY_PUBLIC' \| 'SHOWMYTRADES_PUBLIC'/);
  assert.match(macroData, /SHOWMYTRADES: \{ domain: 'showmytrades\\.com', tier: 'B', frequency: 'EVENT' \}/);
  assert.match(macroData, /data\.payload\.calendarProvider === 'SHOWMYTRADES_PUBLIC' \? 'SHOWMYTRADES_PUBLIC'/);
  assert.match(macroContext, /calendar_verified: calendarVerified/);
  assert.match(macroContext, /evaluatePairEventRisk\(snapshot, symbol/);
  assert.match(macroContext, /const newsLockoutActive = pairEventRisk\.lockoutActive \|\| dossier\.eventRiskLockout/);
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
test('gold research cards wrap long values and desk execution workflow is placed once before research detail', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.equal((dashboard.match(/07 \/ XAUUSD DEDICATED RESEARCH/g) ?? []).length, 1);
  assert.equal((dashboard.match(/<DeskTerminal initialSnapshot=/g) ?? []).length, 1);
  assert.ok(dashboard.indexOf('<DeskTerminal initialSnapshot=') < dashboard.indexOf('06 / CROSS-ASSET TELEMETRY'));
  assert.match(dashboard, /min-w-0 break-words/);
  assert.match(dashboard, /text-sm sm:text-lg/);
  assert.match(dashboard, /3M CMT · TREASURY PROXY/);
});
test('XAUUSD macro context engine requires official macro series and weekly CFTC evidence, not broker spot', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  const route = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(engine, /DFII10/);
  assert.match(engine, /T10YIE/);
  assert.match(engine, /DGS2/);
  assert.match(engine, /DTB3/);
  assert.match(engine, /BAMLH0A0HYM2/);
  assert.match(engine, /VIXCLS/);
  assert.match(engine, /getGoldCot\(snapshot\)/);
  assert.match(engine, /market === 'GOLD'/);
  assert.match(engine, /088691/);
  assert.match(engine, /rollingZScore/);
  assert.match(engine, /FRED_WINDOW = 65/);
  assert.match(engine, /requiredCoreSeries = \['DFII10', 'T10YIE', 'BAMLH0A0HYM2', 'VIXCLS'\]/);
  assert.match(engine, /calculateGoldDriverScore/);
  assert.doesNotMatch(engine, /QUOTE_MAX_AGE_MS|Swissquote|XAUS/);
  assert.match(engine, /INSUFFICIENT_EVIDENCE/);
  assert.match(engine, /latencyMs/);
  assert.match(engine, /goldBiasScore: number \| null/);
  assert.match(route, /MACRO_API_TOKEN/);
  assert.doesNotMatch(route, /CRON_SECRET/);
  assert.match(route, /status: 401/);
  assert.match(route, /timingSafeEqual/);
});
test('XAUUSD fundamental context does not include broker spot or spread fields', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(engine, /getGoldCot\(snapshot\)/);
  assert.doesNotMatch(engine, /source: 'XAUS'|spreadUsd|Swissquote/);
});
test('authenticated macro bridge accepts legacy and per-EA credentials through constant-time comparison', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const auth = read('../lib/macroApiAuth.ts');
  assert.match(route, /process\.env\.MACRO_API_TOKEN/);
  assert.match(route, /process\.env\.MACRO_API_CLIENT_KEYS/);
  assert.match(route, /authenticateMacroApiClient/);
  assert.match(auth, /timingSafeEqual/);
  assert.match(route, /consumePersistentRateLimit/);
});
test('web research terminal does not render server-side intraday technical signals', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(desk, /MT5 BRIDGE · MONITORING ONLY/);
  assert.doesNotMatch(desk, /intradaySignals|INTRADAY RESEARCH|zScore|hurstExponent|Kaufman|ADR|Entry|Stop|Take Profit/);
});
test('dashboard exposes macro research workspaces and keeps account monitoring quote-free', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const desk = read('../app/components/DeskTerminal.tsx');
  for (const anchor of ['desk-terminal', 'matrix', 'bias', 'regimes', 'gold-research', 'positioning', 'catalysts', 'health']) {
    assert.match(dashboard, new RegExp('href="#' + anchor + '"'));
  }
  assert.match(desk, /id="desk-terminal"/);
  assert.match(desk, /MT5 BRIDGE · MONITORING ONLY/);
  assert.doesNotMatch(desk, /PUBLIC REFERENCE BBO|BROKER-VERIFIED MT5 QUOTES|live-quotes|intraday-candles/);
  assert.doesNotMatch(dashboard, /api\/macro\/quotes|macro-quote-strip|LIVE · FINNHUB/);
});
test('MT5 macro bridge rejects unsupported instruments and withholds stale provider prices', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  assert.match(route, /G8_PAIRS\.includes/);
  assert.doesNotMatch(route, /getMarketQuotes|live_quotes/);
  assert.match(route, /decisionScope: 'MACRO_GATE_ONLY'/);
});
test('XAUUSD dashboard and MT5 context use the dedicated gold macro engine', () => {
  const page = read('../app/page.tsx');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const route = read('../app/api/v1/macro-context/route.ts');
  const goldRoute = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(page, /buildGoldMacroContext\(initialSnapshot\)/);
  assert.match(dashboard, /Gold Macro &amp; Liquidity Intelligence/);
  assert.match(route, /const goldContext = symbol === 'XAUUSD' \? await buildGoldMacroContext\(snapshot\) : null/);
  assert.match(route, /goldAvailable/);
  assert.match(route, /goldContext\?\.invalidationTriggers/);
  assert.match(goldRoute, /buildGoldMacroContext\(snapshot\)/);
  assert.match(goldRoute, /evaluateSovereignShield/);
});
test('keyed providers remain approval-gated while the public economic calendar works without a key', () => {
  const macroData = read('../lib/macroData.ts');
  const goldEngine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(macroData, /FRED_DATA_STORAGE_PERMISSION_APPROVED/);
  assert.match(macroData, /FINNHUB_PERSONAL_PLAN_ACTIVE === 'true'/);
  assert.match(macroData, /getShowMyTradesCatalysts\(\)/);
  assert.match(goldEngine, /FRED_DATA_STORAGE_PERMISSION_APPROVED/);
});
test('GDP quarter parsing uses a real digit matcher', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const freshness = read('../lib/macro/freshnessCadence.ts');
  assert.match(freshness, /const quarter = raw\.match/);
  assert.match(freshness, /QUARTERLY: 105/);
  assert.match(dashboard, /isFreshByCadence\(usd\.gdpObservationDate, 'QUARTERLY'\)/);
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
test('gold macro engine uses official Treasury yields and snapshot COT when FRED storage is disabled', () => {
  const gold = read('../lib/macro/goldAndRegimeEngine.ts');
  const treasury = read('../lib/treasuryData.ts');
  assert.ok(gold.includes('getGoldCot(snapshot)'));
  assert.ok(!gold.includes('Swissquote'));
  assert.ok(gold.includes('macro:us-treasury-yields-history-v2'));
  assert.ok(gold.includes("requiredCoreSeries = ['DFII10', 'T10YIE', 'BAMLH0A0HYM2', 'VIXCLS']"));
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
test('pair ranking publishes macro evidence and reports calendar risk separately from opportunity scores', () => {
  const route = read('../app/api/v1/top-pairs/route.ts');
  const board = read('../app/components/PairOpportunityBoard.tsx');
  assert.match(route, /confidence === 'HIGH' \|\| dossier\.confidence === 'MODERATE'/);
  assert.match(route, /Math\.abs\(dossier\.biasScore\) >= 20/);
  assert.match(route, /eventRiskStatus/);
  assert.doesNotMatch(route, /BLOCKED_EVENT_LOCKOUT/);
  assert.match(route, /G8_PAIRS/);
  assert.match(route, /buildGoldMacroContext/);
  assert.match(route, /not a win probability/);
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
  assert.ok(crossAsset.includes("snapshot.vix && isObservationFresh(snapshot.vix.observationDate, 'DAILY')"));
  assert.ok(crossAsset.includes('vixRegime: vixObservation ?'));
  assert.ok(crossAsset.includes('vix: vixObservation?.value ?? null'));
  assert.ok(dashboard.includes('CBOE VIX'));
  assert.ok(dashboard.includes('Not an intraday volatility quote'));
  assert.ok(goldEngine.includes('getCboeVixHistory'));
});
test('provider resilience handles Riksbank single-observation payloads, independently caches EIA legs and gates Gemini by default', () => {
  const international = read('../lib/internationalMacro.ts');
  const macroData = read('../lib/macroData.ts');
  const aiBrief = read('../lib/aiBrief.ts');
  assert.ok(international.includes('nested && Array.isArray(nested.observations)'));
  assert.ok(international.includes("typeof item.date === 'string'"));
  assert.ok(macroData.includes("getCachedData('macro:eia-wti-v2'"));
  assert.ok(macroData.includes("getCachedData('macro:eia-brent-v2'"));
  assert.ok(macroData.includes('AbortSignal.timeout(15_000)'));
  assert.ok(aiBrief.includes("GEMINI_MACRO_BRIEF_ENABLED !== 'true'"));
  assert.ok(aiBrief.includes("'macro:ai-brief:v4'"));
});
test('gold score uses official macro inputs while optional curve and CFTC evidence do not gate it', () => {
  const engine = read('../lib/macro/goldAndRegimeEngine.ts');
  assert.match(engine, /const realYield = drivers\.DFII10\.value/);
  assert.match(engine, /realYield > 2\.25/);
  assert.match(engine, /snapshotVix/);
  assert.match(engine, /cot\.nonCommercialNet/);
  assert.match(engine, /twoYearMinusThreeMonthPct/);
  assert.doesNotMatch(engine, /drivers\.twoYearMinusThreeMonthPct !== null/);
  assert.doesNotMatch(engine, /drivers\.DFII10\.zScore65 !== null && drivers\.twoYearMinusThreeMonthPct/);
});
test('EA macro context exposes flat deterministic session, lockout, regime and per-symbol bias fields', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  assert.match(route, /allowedToTrade/);
  assert.match(route, /newsLockoutActive/);
  assert.match(route, /activeMarketSession/);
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
test('public ShowMyTrades calendar health requires recent retrieval and verified forward coverage', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /getShowMyTradesCatalysts\(\)/);
  assert.match(macroData, /calendarRetrievedAtUtc/);
  assert.match(macroData, /calendarCoverageEndUtc/);
  assert.match(telemetry, /isForwardCalendarVerified\(snapshot\)/);
  assert.match(telemetry, /calendarActive = isForwardCalendarVerified\(snapshot\)/);
  assert.match(telemetry, /lastSuccessfulSyncUtc: calendarActive \? snapshot\.calendarRetrievedAtUtc/);
});
test('manual journal and calculator workflows are retired while the macro currency matrix remains', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.doesNotMatch(desk, /exportJournal|calculatorInputsValid|LIVE RISK CALCULATOR|desk-position-sizing/);
  assert.match(dashboard, /Global Central Bank Policy Matrix/);
  const diagnostics = read('../app/components/EABridgeDiagnostics.tsx');
  assert.match(diagnostics, /ZONE 4/);
  assert.match(diagnostics, /MacroLyncBridge\.mqh/);
});
test('Force Sync refreshes macro snapshot and gold fundamental context only', () => {
  const snapshotRoute = read('../app/api/macro/snapshot/route.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(snapshotRoute, /new URL\(request\.url\)\.searchParams\.get\('force'\) === 'true'/);
  assert.match(snapshotRoute, /getMacroSnapshot\(forceRefresh\)/);
  assert.match(desk, /api\/macro\/snapshot\?force=true/);
  assert.match(desk, /api\/macro\/gold-context/);
  assert.match(desk, /onSnapshotChange\(freshSnapshot as unknown as MacroSnapshot\)/);
  assert.match(desk, /goldResponse\.ok/);
  assert.match(desk, /onGoldContextChange\(goldContext\)/);
});
test('Sovereign Shield fails closed when VIX evidence is missing or invalid', () => {
  const shield = read('../lib/quant/sovereignShield.ts');
  const deskTypes = read('../types/desk.ts');
  assert.match(shield, /!vixAvailable \? 'DATA_UNAVAILABLE'/);
  assert.match(shield, /status === 'DATA_UNAVAILABLE'/);
  assert.match(shield, /!vixAvailable\) reasons\.push\('VIX_UNAVAILABLE'\)/);
  assert.match(shield, /vix >= 28/);
  assert.match(deskTypes, /'DATA_UNAVAILABLE'/);
  const macroContext = read('../app/api/v1/macro-context/route.ts');
  const xauContext = read('../app/api/v1/xauusd-context/route.ts');
  assert.match(macroContext, /const freshVix = snapshot\.vix && isFreshByCadence\(snapshot\.vix\.observationDate, 'DAILY'\)/);
  assert.match(xauContext, /drivers\.VIXCLS\.state === 'HEALTHY' \? context\.drivers\.VIXCLS\.value : null/);
});
test('broker trade history derives outcomes only from reconciled MT5 deals, without synthetic journal context', () => {
  const accounts = read('../app/accounts/page.tsx');
  assert.match(accounts, /const netDeal = \(deal: Deal\): number \| null =>/);
  assert.match(accounts, /if \(!deal\.costs_verified \|\| deal\.commission === null \|\| deal\.swap === null \|\| deal\.fee === null\) return null/);
  assert.match(accounts, /selectedDeals\.forEach\(\(deal\) =>/);
  assert.match(accounts, /if \(!deal\.position_id\) return/);
  assert.match(accounts, /items\.some\(\(deal\) => deal\.entry_type === 'IN'\)/);
  assert.match(accounts, /items\.some\(closesPosition\)/);
  assert.match(accounts, /net: items\.every\(\(deal\) => netDeal\(deal\) !== null\)/);
  assert.doesNotMatch(accounts, /riskPct|rMultiple|macroBiasScore|hurstRegime|vixLevel/);
});
test('account history attribution uses the broker-recorded position instrument and direction', () => {
  const accounts = read('../app/accounts/page.tsx');
  assert.match(accounts, /symbol: entry\.symbol/);
  assert.match(accounts, /side: entry\.side/);
  assert.match(accounts, /positionId/);
  assert.doesNotMatch(accounts, /generatePairDossier|journalSymbol|calculator/i);
});
test('authenticated EA governance context is separate from retired web technical endpoints', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  const bridge = read('../public/MacroLyncBridge.mqh');
  assert.doesNotMatch(route, /api\/v1\/intraday-signals/);
  assert.match(route, /decisionScope: 'MACRO_GATE_ONLY'/);
  assert.match(route, /allowedDirection: effectiveAllowed \? macroAllowedDirection/);
  assert.doesNotMatch(types, /IntradaySignal/);
  assert.doesNotMatch(bridge, /MacroLyncSignal|GetSignal|GetRecommendedSL|selected_signal_json|atr_sl_pips|atr_tp_pips/);
});
test('desk contains no intraday technical research cards or execution placeholders', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(desk, /Institutional monitoring and governance/);
  assert.doesNotMatch(desk, /INTRADAY RESEARCH|intradaySignals|zScore|hurstExponent|\bker\b|adrUsedPct|entryPrice|stopLoss|takeProfit/);
});
test('provider health reports real EIA and Treasury dates and distinguishes active CPI fallbacks', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const types = read('../types/macro.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(telemetry, /snapshot\.energyMarkets\?\.wti\.observationDate/);
  assert.match(telemetry, /snapshot\.usTreasury\?\.observationDate/);
  assert.match(telemetry, /bis\.status === 'HEALTHY'/);
  assert.match(telemetry, /status: 'STANDBY'/);
  assert.match(telemetry, /eur\?\.policyRateProvider === 'ECB'/);
  assert.match(telemetry, /ecbDirect\.status === 'HEALTHY'/);
  assert.match(telemetry, /Fresh annual CPI for/);
  assert.match(telemetry, /Spread requires both fresh legs on the same observation date/);
  assert.match(telemetry, /TOTAL OUTAGE/);
  assert.match(telemetry, /freshG8Policy\.length/);
  assert.match(types, /'STANDBY'/);
  assert.match(dashboard, /STANDBY • BIS ACTIVE/);
  assert.match(dashboard, /const wtiFresh = isFreshEnergyObservation/);
  assert.match(dashboard, /const brentFresh = isFreshEnergyObservation/);
  assert.match(dashboard, /getSynchronizedBrentWtiSpread/);
  assert.match(dashboard, /const treasuryFresh = isFreshByCadence\(snapshot\.usTreasury\?\.observationDate, 'DAILY'\)/);
});
test('all distributable MacroLync MT5 bridge copies share one authenticated governance contract', () => {
  const canonicalBridge = read('../public/MacroLyncBridge.mqh');
  assert.equal(read('../mql5/MacroLyncBridge.mqh'), canonicalBridge);
  assert.equal(read('../public/mql5/MacroLyncBridge.mqh'), canonicalBridge);
  assert.match(canonicalBridge, /Authorization: Bearer/);
  assert.match(canonicalBridge, /IsMacroTradePermitted/);
  assert.match(canonicalBridge, /ShouldEmergencyFlatten/);
  assert.doesNotMatch(canonicalBridge, /OrderSend|PositionModify|PositionClose|MacroLyncSignal|GetSignal/);
});
test('macro context exposes macro governance only and bridge does not parse technical placeholders', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const types = read('../types/desk.ts');
  const bridge = read('../public/MacroLyncBridge.mqh');
  assert.match(route, /deskStatus/);
  assert.match(route, /maxRiskPct/);
  assert.match(route, /activeSessionWat/);
  assert.match(route, /deskLockoutReason/);
  for (const field of ['zScore','hurstExponent','ker','adrUsedPct','pdh','pdl','entryPrice','stopLoss','takeProfit1','takeProfit2','spreadBlowoutBlock']) {
    assert.doesNotMatch(route, new RegExp('\\b' + field + '\\b'));
    assert.doesNotMatch(types, new RegExp('\\b' + field + '\\b'));
  }
  for (const field of ['z_score','hurst_exponent','ker','adr_used_pct','pdh','pdl','entry_price','stop_loss','take_profit1','take_profit2','intraday_signal_state','recommended_sl']) {
    assert.doesNotMatch(bridge, new RegExp('\\b' + field + '\\b'));
  }
  assert.doesNotMatch(bridge, /selected_signal_json|signalState|takeProfit/);
  assert.match(bridge, /context\.desk_status == "LOCKOUT" && context\.max_risk_pct != 0\.0/);
  assert.match(bridge, /context\.allowed_to_trade = false/);
});
test('London uses fixed WAT hours and New York follows its DST-aware local session', async () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  const sessions = await import('../lib/marketSessions.ts');
  assert.match(route, /getActiveMarketSession/);
  assert.doesNotMatch(desk, /getActiveMarketSession|liquidityWindowActive/);
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T13:30:00Z')), 'NEW_YORK');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-07-13T12:30:00Z')), 'NEW_YORK');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T12:30:00Z')), 'CLOSED');
  assert.equal(sessions.getActiveMarketSession(new Date('2026-01-12T08:30:00Z')), 'LONDON');
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-10T21:30:00Z')), true);
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-12T20:30:00Z')), true);
  assert.equal(sessions.isForexMarketWeekendClosed(new Date('2026-07-12T21:30:00Z')), false);
  assert.match(sessions.getNextMarketSessionOpenUtc.toString(), /America\/New_York/);
  assert.match(desk, /Monitoring &amp; Governance/);
  assert.match(desk, /MT5 BRIDGE · MONITORING ONLY/);
  assert.match(desk, /No fresh MT5 heartbeat/);
});
test('desk shows governance monitoring without broker quote grid or satellite-selection controls', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(desk, /OPEN EXPOSURE/);
  assert.match(desk, /EQUITY/);
  assert.match(desk, /BALANCE/);
  assert.match(desk, /GLOBAL EA KILL SWITCH/);
  assert.doesNotMatch(desk, /activeSatelliteSymbol|CORE #1|SATELLITE ·|live-quotes/);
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
  assert.match(desk, /No fresh MT5 heartbeat/);
  assert.match(desk, /GLOBAL EA KILL SWITCH/);
  assert.doesNotMatch(desk, /PUBLIC REFERENCE BBO|BROKER-VERIFIED MT5 QUOTES|live-quotes/);
  assert.doesNotMatch(desk, /ticketBalance|manualClosedTradesPnl|currentManualEquity|LIVE RISK CALCULATOR|desk-position-sizing/);
  assert.match(accounts, /selected\.equity/);
  assert.match(accounts, /account_mode/);
  assert.match(accounts, /Closed broker trade history/);
  assert.doesNotMatch(accounts, /ManualTrade|profitSweeps|manualTrades/);
  const validationEngine = read('../lib/quant/monteCarloEngine.ts');
  const validationPage = read('../app/validation/page.tsx');
  assert.doesNotMatch(validationEngine, /initialBalance = 10_000|volume: 0\.1|profit \/ 50|net \/ 100|99\.9/);
  assert.match(validationPage, /No qualifying chronological sample/);
  assert.match(validationPage, /Load linked MT5 history/);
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

test('MT5 account publisher sends account-health and governance telemetry only', () => {
  const publisher = read('../public/MacroLyncAccountPublisher.mq5');
  const accountSync = read('../app/api/v1/account-sync/route.ts');
  assert.match(publisher, /InpSyncIntervalSeconds = 15/);
  assert.match(publisher, /dailyStatsTimeBasis/);
  assert.match(publisher, /BuildDailyClosedStats/);
  assert.match(publisher, /openCurrencyLegs/);
  assert.doesNotMatch(publisher, /BuildQuotes|PERIOD_M5|PERIOD_D1|liveBrokerSpread|spreadSymbol|bid|ask/);
  assert.match(accountSync, /recordMT5Heartbeat/);
  assert.match(accountSync, /dailyStatsTimeBasis === 'BROKER_SERVER_DAY'/);
  assert.match(accountSync, /ignoredLegacyFields/);
  assert.doesNotMatch(accountSync, /macrolinc_market_quotes|macrolinc_market_candles|spreadValid/);
  assert.doesNotMatch(publisher, /OrderSend|CTrade|PositionClose/);
});

test('web technical endpoints are retired and MT5 read access is limited to account identity', () => {
  const helper = read('../lib/mt5AccountAccess.ts');
  for (const route of ['live-quotes', 'intraday-candles', 'intraday-signals']) {
    assert.equal(existsSync(new URL('../app/api/v1/' + route + '/route.ts', import.meta.url)), false);
  }
  assert.match(helper, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(helper, /timingSafeEqual/);
  assert.match(helper, /getMt5AccountMarketIdentity/);
  assert.doesNotMatch(helper, /macrolinc_market_(quotes|candles)|getMt5AccountQuotes|getMt5AccountCandles/);
});

test('desk consumes the selected private MT5 account and labels public reference data honestly', () => {
  const desk = read('../app/components/DeskTerminal.tsx');
  const accounts = read('../app/accounts/page.tsx');
  assert.match(desk, /api\/v1\/account-session/);
  assert.match(desk, /COOKIE_SESSION/);
  assert.match(desk, /macrolinc-selected-account-key/);
  assert.match(desk, /accountKey/);
  assert.match(desk, /OPEN EXPOSURE/);
  assert.match(desk, /EQUITY/);
  assert.doesNotMatch(desk, /PUBLIC REFERENCE BBO|BROKER-VERIFIED MT5 QUOTES|live-quotes/);
  assert.match(accounts, /macrolinc-selected-account-key/);
});


test('MT5 accounts page is a read-only broker ledger with no manual trade journal or profit-sweep template', () => {
  const page = read('../app/accounts/page.tsx');
  const accountSync = read('../app/api/v1/account-sync/route.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  assert.match(page, /closed broker trade history/i);
  assert.match(page, /deal_time_server/);
  assert.match(page, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(page, /LATEST EA HEARTBEAT/);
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

test('validation workspace uses isolated real/demo MT5 history or imported reports, never the retired manual ledger', () => {
  const page = read('../app/validation/page.tsx');
  assert.match(page, /Load linked MT5 history/);
  assert.match(page, /MT5_BACKTEST_CSV/);
  assert.match(page, /account_mode !== 'REAL' && account.account_mode !== 'DEMO'/);
  assert.match(page, /MT5_DEMO_HISTORY/);
  assert.match(page, /cannot satisfy REAL-account governance or live deployment approval/);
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


test('EA-neutral MacroLync adapter is local-only and does not gate or cap proposals', () => {
  assert.match(eaAdapter, /#include "MacroLync_Client\.mqh"/);
  assert.match(eaAdapter, /MacroLyncEvaluateEA/);
  assert.match(eaAdapter, /ML_EvaluateProposal/);
  assert.match(eaAdapter, /OBSERVATIONAL_ONLY_NO_APP_RESTRICTION/);
  assert.doesNotMatch(eaAdapter, /MacroLyncGetMacroContext|WebRequest|requested_risk_pct > ceiling|global_kill_switch_active|native_calendar_verified/);
  assert.doesNotMatch(eaAdapter, /OrderSend|CTrade|PositionClose|PositionModify/);
  assert.match(eaIntegrationGuide, /Integrated Quant_Core/);
  assert.match(eaIntegrationGuide, /MQL5\/Include\/MacroLync/);
  assert.match(eaIntegrationGuide, /MetaEditor/);
});

const healthyShiftTelemetry = () => ({
  evaluatedAtUtc: '2026-12-10T12:00:00.000Z',
  calendarVerified: true,
  calendarAgeSeconds: 60,
  eventLockout: false,
  rolloverLockout: false,
  heartbeatAgeSeconds: 10,
  globalKillSwitch: false,
  atrRatio: 1,
  realizedRangeRatio: 1,
  volatilityZ: 0,
  spreadRatio: 1,
  spreadRobustZ: 0,
  tickGapSeconds: 1,
  expectedTickGapSeconds: 1,
  usdImpulseZ: 0,
  crossPairDislocationBps: 0,
  crossPairDislocationZ: 0,
  trendSlopeInflection: false,
  dailyLossPct: 0,
  hwmDrawdownPct: 0,
  marginUsagePct: 5,
  fiveMinuteDrawdownVelocityPct: 0,
});

test('market-shift detector fails closed on stale or incomplete required evidence', () => {
  const stale = evaluateMarketShift({ ...healthyShiftTelemetry(), calendarAgeSeconds: 901 });
  assert.equal(stale.state, 'EVENT_LOCKOUT');
  assert.equal(stale.verdict, 'ABSTAIN');
  assert.equal(stale.riskCeilingPct, 0);

  const missing = evaluateMarketShift({ ...healthyShiftTelemetry(), usdImpulseZ: null });
  assert.equal(missing.state, 'EVENT_LOCKOUT');
  assert.equal(missing.verdict, 'ABSTAIN');
  assert.ok(missing.reasons.includes('MISSING_USD_IMPULSE_Z'));
});

test('market-shift detector blocks scheduled event and rollover windows', () => {
  const event = evaluateMarketShift({ ...healthyShiftTelemetry(), eventLockout: true });
  assert.equal(event.state, 'EVENT_LOCKOUT');
  assert.equal(event.verdict, 'REJECT');

  const rollover = evaluateMarketShift({ ...healthyShiftTelemetry(), rolloverLockout: true });
  assert.equal(rollover.state, 'EVENT_LOCKOUT');
  assert.equal(rollover.riskCeilingPct, 0);
});

test('market-shift detector rejects abrupt spread, volatility and cross-pair shocks', () => {
  const spread = evaluateMarketShift({ ...healthyShiftTelemetry(), spreadRatio: 3.1 });
  assert.equal(spread.state, 'REGIME_SHIFT');
  assert.equal(spread.riskCeilingPct, 0);

  const volatility = evaluateMarketShift({
    ...healthyShiftTelemetry(), atrRatio: 2.7, volatilityZ: 3.4,
  });
  assert.equal(volatility.state, 'REGIME_SHIFT');

  const dislocation = evaluateMarketShift({
    ...healthyShiftTelemetry(), crossPairDislocationBps: 12, crossPairDislocationZ: 3.5,
  });
  assert.equal(dislocation.state, 'REGIME_SHIFT');
});

test('market-shift detector reduces risk during elevated conditions and enforces capital locks', () => {
  const elevated = evaluateMarketShift({ ...healthyShiftTelemetry(), atrRatio: 1.9 });
  assert.equal(elevated.state, 'ELEVATED_VOL');
  assert.equal(elevated.verdict, 'REDUCE');
  assert.equal(elevated.riskCeilingPct, 0.125);

  const daily = evaluateMarketShift({ ...healthyShiftTelemetry(), dailyLossPct: 1.01 });
  assert.equal(daily.state, 'KILL_SWITCH');
  assert.equal(daily.verdict, 'REJECT');

  const hwm = evaluateMarketShift({ ...healthyShiftTelemetry(), hwmDrawdownPct: 4.01 });
  assert.equal(hwm.state, 'KILL_SWITCH');

  const heartbeat = evaluateMarketShift({ ...healthyShiftTelemetry(), heartbeatAgeSeconds: 91 });
  assert.equal(heartbeat.state, 'EVENT_LOCKOUT');
  assert.equal(heartbeat.verdict, 'ABSTAIN');
});

test('market-shift detector only grants the configured normal ceiling with complete healthy evidence', () => {
  const normal = evaluateMarketShift(healthyShiftTelemetry());
  assert.equal(normal.state, 'NORMAL');
  assert.equal(normal.verdict, 'APPROVE');
  assert.equal(normal.riskCeilingPct, 0.25);
});

test('Treasury same-day UTC observations are not falsely rejected as future dates', () => {
  const treasury = read('../lib/treasuryData.ts');
  assert.match(treasury, /Date\.parse\(matched\.date \+ 'T00:00:00Z'\)/);
  assert.doesNotMatch(treasury, /matched\.date \+ 'T23:59:59Z'/);
  assert.match(treasury, /observationDateStartUtc > Date\.now\(\) \+ 5 \* 60_000/);
});
