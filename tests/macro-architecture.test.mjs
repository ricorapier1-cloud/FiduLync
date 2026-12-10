import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ownerPage = read('../app/owner/page.tsx');
const storePageExists = existsSync(new URL('../app/store/page.tsx', import.meta.url));
const accountPage = read('../app/account/page.tsx');
const analyticsPage = read('../app/analytics/page.tsx');
const macroContextRoute = read('../app/api/v1/macro-context/route.ts');
const notebookPage = read('../app/notebook/page.tsx');
const legacySignalRoute = read('../app/api/v1/macro-signal/route.ts');
const macroEngine = read('../lib/macroEngine.ts');

test('security: owner login and control-console implementation is absent; /owner remains a genuine 404', () => {
  assert.match(ownerPage, /notFound\(\)/);
  assert.doesNotMatch(ownerPage, /password|auth|login|Supabase/i);
  for (const retiredPath of [
    '../components/OwnerConsole.tsx',
    '../app/owner/OwnerOperations.tsx',
    '../app/owner/OwnerControlPlane.tsx',
    '../lib/ownerAuth.ts',
    '../app/api/owner/verify/route.ts',
    '../app/api/owner/operations/route.ts',
    '../app/api/owner/control-plane/route.ts',
    '../app/api/owner/diagnostics/route.ts',
    '../app/api/owner/mt5-installations/route.ts',
    '../app/api/owner/licenses/route.ts',
    '../app/api/mt5/installations/route.ts',
  ]) assert.equal(existsSync(new URL(retiredPath, import.meta.url)), false, retiredPath);
  for (const retiredPath of [
    '../app/api/v1/market-data/ingest/route.ts',
    '../app/api/mt5/ingest/route.ts',
    '../scripts/mt5_market_publisher.py',
    '../docs/OWNER_HYBRID_MARKET_DATA_RUNBOOK.md',
  ]) assert.equal(existsSync(new URL(retiredPath, import.meta.url)), false, retiredPath);
});

test('security: commercial account/store surfaces redirect and retired storefront components are absent', () => {
  assert.equal(storePageExists, false, 'retired commercial store route must not exist');
  assert.match(accountPage, /redirect\('\/'\)/);
  assert.doesNotMatch(accountPage, /PaystackCheckout|paystack/i);
  assert.doesNotMatch(accountPage, /PaystackCheckout|paystack/i);
  for (const retiredPath of [
    '../components/CustomerLicensePortal.tsx',
    '../components/QuantStrategyCatalog.tsx',
    '../components/TopPairBanner.tsx',
  ]) assert.equal(existsSync(new URL(retiredPath, import.meta.url)), false, retiredPath);
});

test('architecture: web desk separates macro research from account and kill-switch monitoring', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.doesNotMatch(dashboard, /api\/macro\/quotes|macro-quote-strip|MarketQuote|initialQuotes/);
  assert.match(desk, /MT5 BRIDGE · MONITORING ONLY/);
  assert.match(desk, /api\/v1\/mt5-status/);
  assert.match(desk, /api\/v1\/macro-kill-switch/);
  assert.match(desk, /Broker health does not alter any fundamental score or directional macro verdict/);
  assert.doesNotMatch(desk, /api\/v1\/live-quotes|api\/v1\/intraday-candles|PUBLIC REFERENCE BBO|BROKER-VERIFIED MT5 QUOTES/);
});

test('architecture: /analytics routes to the live cross-asset matrix', () => {
  assert.match(analyticsPage, /redirect\('\/#regimes'\)/);
});

test('security: macro context API accepts only the private read-only service credential and fails closed', () => {
  assert.match(macroContextRoute, /MACRO_API_TOKEN/);
  assert.match(macroContextRoute, /import 'server-only'/);
  assert.doesNotMatch(macroContextRoute, /MACROLYNC_API_SECRET|ALGO_PRIVATE_API_KEY/);
  assert.match(macroContextRoute, /x-macro-key/);
  assert.match(macroContextRoute, /authenticateMacroApiClient/);
  assert.match(read('../lib/macroApiAuth.ts'), /timingSafeEqual/);
  assert.doesNotMatch(macroContextRoute, /flmt5_|mt5_installations/);
  assert.match(macroContextRoute, /status: 503/);
  assert.match(macroContextRoute, /timingSafeEqual/);
  assert.doesNotMatch(macroContextRoute, /isLocalhost|if \(!macroSecret\) return true/);
});

test('architecture: macro context API is read-only and contains no order execution', () => {
  assert.match(macroContextRoute, /export async function GET/);
  assert.doesNotMatch(macroContextRoute, /export async function POST/);
  assert.doesNotMatch(macroContextRoute, /OrderSend|executeOrder|brokerPassword|tradeLot/i);
  assert.match(macroContextRoute, /consume_api_rate_limit/);
  assert.match(macroContextRoute, /decision_status/);
  assert.match(macroContextRoute, /UNVERIFIED_CALENDAR/);
  assert.match(macroContextRoute, /news_lockout: newsLockoutActive/);
  assert.match(macroContextRoute, /evaluatePairEventRisk\(snapshot, symbol/);
  assert.match(macroContextRoute, /macroConviction\.macroConvictionScore >= 65/);
  assert.match(macroContextRoute, /macroConviction\.liquidityWindowActive/);
  assert.match(macroContextRoute, /pointInTimeIntegrity\.status === 'VERIFIED'/);
  assert.match(macroContextRoute, /Retry-After/);
});
test('macro-context v1 preserves its UTC contract and denies permission when required evidence is absent', () => {
  assert.match(macroContextRoute, /schema_version: MACRO_CONTEXT_V1_SCHEMA_VERSION/);
  assert.match(macroContextRoute, /generated_at_utc: new Date\(\)\.toISOString\(\)/);
  for (const field of ['macro_bias_score', 'directional_regime', 'event_lockout', 'lockout_reason',
    'next_catalyst_utc', 'minutes_to_release', 'global_kill_switch', 'risk_multiplier']) {
    assert.match(macroContextRoute, new RegExp(`${field}:`));
  }
  assert.match(macroContextRoute, /global_kill_switch:\s*\{\s*active: globalKillSwitch\.active/);
  assert.match(macroContextRoute, /macro_bias_score: macroBiasScore/);
  assert.match(macroContextRoute, /event_lockout: newsLockoutActive/);
  assert.match(macroContextRoute, /const allowedToTrade = Boolean\(/);
  assert.match(macroContextRoute, /const effectiveAllowed = allowedToTrade/);
  assert.match(macroContextRoute, /allowedToTrade: effectiveAllowed/);
  assert.match(macroContextRoute, /allowedDirection: effectiveAllowed \? macroAllowedDirection : 'NONE'/);
  assert.match(macroContextRoute, /maxRiskPct: effectiveAllowed && !globalKillSwitch\.active \? sovereignShield\.maxAllowedRiskPct : 0/);
});
test('macro-context v2 separates fundamental research from execution clearance while retaining v1', () => {
  const v2Route = read('../app/api/v2/macro-context/route.ts');
  const v2Builder = read('../lib/macroContextV2.ts');
  assert.match(v2Route, /getMacroContextV1\(request\)/);
  assert.match(v2Route, /buildMacroContextV2\(payload\)/);
  assert.match(v2Builder, /schema_version: '2\.0\.0'/);
  assert.match(v2Builder, /research_direction: getResearchDirection/);
  assert.match(v2Builder, /authorized: payload\.allowedToTrade/);
  assert.match(v2Builder, /daily_governance: payload\.daily_governance/);
  assert.doesNotMatch(v2Builder.slice(v2Builder.indexOf('research_context:'), v2Builder.indexOf('execution_clearance:')), /daily_governance|allowedToTrade|killSwitchActive/);
});
test('section anchor targets reserve space below the sticky navigation on mobile', () => {
  const globalCss = read('../app/globals.css');
  const macroCss = read('../app/macro.css');
  const opportunities = read('../app/components/PairOpportunityBoard.tsx');
  assert.match(globalCss, /@media \(max-width: 720px\)[\s\S]*html \{ scroll-padding-top: 112px; \}/);
  assert.match(macroCss, /\.macro-page section\[id\] \{ scroll-margin-top: 112px; \}/);
  assert.match(opportunities, /<section id="opportunities" className="macro-section/);
});
test('architecture: manual journal is retired and legacy route redirects to account intelligence', () => {
  assert.match(notebookPage, /redirect\('\/research\/notebook'\)/);
  const shell = read('../components/PlatformShell.tsx');
  const footer = read('../components/PlatformFooter.tsx');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(shell, /Portfolio & Accounts/);
  assert.match(footer, /Portfolio &amp; Account Intelligence/);
  assert.doesNotMatch(shell + footer + desk, /Trade Journal|Position Sizing|LIVE RISK CALCULATOR|WAT Daily Circuit Breaker|Mandatory 6\/6 Pre-Trade Gate/);
  assert.doesNotMatch(desk, /fidulync-quant-trade-journal-v1|fidulync-desk-journal-v1/);
});


test('public MT5 bridge consumes macro governance and posts risk telemetry without order execution', () => {
  const bridge = read('../public/mql5/MacroLyncBridge.mqh');
  assert.match(bridge, /api\/v1\/macro-context/);
  assert.match(bridge, /research_direction/);
  assert.match(bridge, /research_status/);
  assert.match(bridge, /authorized/);
  assert.match(bridge, /Authorization: Bearer/);
  assert.match(bridge, /macro_bias_score/);
  assert.match(bridge, /directional_regime/);
  assert.match(bridge, /global_kill_switch/);
  assert.match(bridge, /risk_multiplier/);
  assert.match(bridge, /floatingPnl/);
  assert.match(bridge, /exposureByCurrency/);
  assert.match(bridge, /allowedToTrade/);
  assert.match(bridge, /newsLockoutActive/);
  assert.match(bridge, /activeSession/);
  assert.match(bridge, /macroRiskRegime/);
  assert.match(bridge, /directionalVerdict/);
  assert.match(bridge, /context\.allowed_to_trade = allowed == "true"/);
  assert.doesNotMatch(bridge, /OrderSend|OrderModify|OrderClose|MacroLyncSignal|GetSignal|atr_sl_pips|atr_tp_pips|SymbolInfoTick/);
  assert.doesNotMatch(bridge, /license_key|LogClosedTrade|SimulateTesterSignal|api\/v1\/macro-signal/i);
  for (const legacyFile of [
    '../public/downloads/AlgoLync_EA_README.txt',
    '../public/downloads/Eridam_Nexus_Adaptive_Demo.mq5',
    '../public/downloads/MacroLyncLicense.mqh',
    '../public/downloads/MacroLync_G10_Breakout_Test.mq5',
    '../public/downloads/MacroLync_Session_Momentum_Test.mq5',
    '../public/downloads/Velocity_Vault_Momentum_Demo.mq5',
  ]) assert.equal(existsSync(new URL(legacyFile, import.meta.url)), false, legacyFile);
  for (const legacyEngine of ['../lib/signalEngine.ts', '../lib/technicalEngine.ts', '../lib/macro/centralBankEngine.ts'])
    assert.equal(existsSync(new URL(legacyEngine, import.meta.url)), false, legacyEngine);
});

test('research pages exist', () => {
  assert.ok(existsSync(new URL('../app/notebook/page.tsx', import.meta.url)));
  assert.ok(existsSync(new URL('../app/research/page.tsx', import.meta.url)));
  assert.ok(existsSync(new URL('../app/research/notebook/page.tsx', import.meta.url)));
  assert.ok(existsSync(new URL('../app/components/ResearchNotebook.tsx', import.meta.url)));
  assert.ok(existsSync(new URL('../app/validation/page.tsx', import.meta.url)));
  assert.ok(existsSync(new URL('../app/workbench/page.tsx', import.meta.url)));
});

test('legacy macro-signal endpoint is retired and macro scoring fails closed', () => {
  assert.match(legacySignalRoute, /status: 410/);
  assert.match(legacySignalRoute, /api\/v1\/macro-context/);
  assert.match(macroEngine, /policyRateObservationDate/);
  assert.match(macroEngine, /inflationObservationDate/);
  assert.match(macroEngine, /if \(!verified\(base\) \|\| !verified\(quote\)\) return null/);
});


test('legacy storefront, licensing, payments and execution APIs are blocked at the application edge', () => {
  const proxy = read('../proxy.ts');
  assert.match(proxy, /export function proxy/);
  assert.match(proxy, /status: 410/);
  for (const route of [
    '/api/v1/create-checkout',
    '/api/v1/customer-portal',
    '/api/v1/paystack-webhook',
    '/api/v1/license-bind',
    '/api/v1/trade-log',
    '/api/mt5/ingest',
  ]) assert.ok(proxy.includes(route), route);
  assert.doesNotMatch(proxy, /'\/api\/v1\/top-pairs'/);
  assert.doesNotMatch(read('../app/components/MacroDashboard.tsx'), /TopPairBanner|top-pairs/);
});

test('architecture: one evidence-gated macro opportunity board is integrated into the main research flow', () => {
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const board = read('../app/components/PairOpportunityBoard.tsx');
  const route = read('../app/api/v1/top-pairs/route.ts');
  assert.match(dashboard, /PairOpportunityBoard/);
  assert.match(dashboard, /href="#opportunities"/);
  assert.ok(board.includes("api/v1/top-pairs"));
  assert.ok(route.includes("confidence === 'HIGH' || dossier.confidence === 'MODERATE'"));
  assert.ok(route.includes('NO_QUALIFIED_CANDIDATES'));
  assert.doesNotMatch(route, /divergence_pair: pair/);
});


test('service worker never serves cached API data and removes obsolete application caches', () => {
  const worker = read('../public/sw.js');
  assert.match(worker, /caches\.keys\(\)/);
  assert.match(worker, /caches\.delete\(name\)/);
  assert.match(worker, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(worker, /request\.method !== 'GET'/);
  assert.match(worker, /caches\.match\('\/'\)/);
  assert.doesNotMatch(worker, /caches\.match\(event\.request\)\.then\(\(response\) => response \|\| fetch\(event\.request\)\)/);
});
