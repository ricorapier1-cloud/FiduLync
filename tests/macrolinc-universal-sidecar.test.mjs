import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('V1 sidecar exposes telemetry POST, observational status GET and disabled governance writes',()=>{
 const route=read('app/api/macrolync/telemetry/route.ts');
 assert.match(route,/export async function POST/);assert.match(route,/export async function GET/);assert.match(route,/export async function PUT/);
 assert.match(route,/schema_version:'1\.0'/);assert.match(route,/mode:'OBSERVATIONAL_ONLY'/);
 assert.match(route,/governance writes are disabled/i);assert.match(route,/consumeRequestRateLimit/);assert.match(route,/macrolinc_ingest_terminal_telemetry/);
});
test('status endpoint returns safe neutral defaults for an undiscovered account',()=>{
 const route=read('app/api/macrolync/telemetry/route.ts');
 assert.match(route,/global:\{bias:0,risk_mult:1,pause_entries:false\}/);
 assert.match(route,/overrides:\[\]/);
});
test('database migration creates isolated accounts, EA instances, append-only snapshots and scoped rules',()=>{
 const sql=read('supabase/migrations/20261219040000_macrolinc_universal_sidecar_v1.sql');
 for(const name of ['macrolinc_accounts','macrolinc_ea_instances','macrolinc_telemetry_snapshots','macrolinc_governance_rules'])assert.match(sql,new RegExp('create table if not exists public\\.'+name));
 assert.match(sql,/unique\(account_login, broker_server\)/);assert.match(sql,/unique\(account_id, magic\)/);
 assert.match(sql,/enable row level security/);assert.match(sql,/revoke all/);
});
test('MT5 bridge is timer-polled and never places or modifies orders',()=>{
 const bridge=read('public/mt5/MacroLync_Bridge_V1_0.mq5');
 assert.match(bridge,/EventSetTimer\(\(int\)MathMax\(60,InpPollSeconds\)\)/);assert.match(bridge,/void OnTimer\(\)\{ML_Poll\(\);\}/);assert.match(bridge,/OnInit\(\)[\s\S]*?ML_Poll\(\);\s*return INIT_SUCCEEDED/);
 assert.doesNotMatch(bridge,/OrderSend|CTrade|PositionModify|PositionClose/);
 assert.match(bridge,/api\/macrolync\/telemetry/);
});
test('MT5 client is network-free and never applies app-side trade restrictions',()=>{
 const client=read('public/mt5/MacroLync_Client.mqh');
 assert.doesNotMatch(client,/WebRequest/);assert.match(client,/ML_EvaluateProposal/);
 assert.match(client,/bias=0/);assert.match(client,/risk_mult=1\.0/);assert.match(client,/pause_entries=false/);
 assert.match(client,/OBSERVATIONAL_ONLY_NO_APP_RESTRICTION/);assert.doesNotMatch(client,/decision\.verdict=ML_SIDECAR_REJECT/);
});
test('public MT5 distribution files contain no embedded credentials',()=>{
 for(const p of ['public/mt5/MacroLync_Bridge_V1_0.mq5','public/mt5/MacroLync_Client.mqh']){
  const source=read(p);assert.doesNotMatch(source,/Bearer [A-Za-z0-9_-]{24,}/);assert.doesNotMatch(source,/MT5_ACCOUNT_INGEST_TOKEN|SUPABASE_SERVICE_ROLE_KEY/);
 }
});

test('production sidecar authentication fails closed when no bridge credential is configured',()=>{
 const route=read('app/api/macrolync/telemetry/route.ts');assert.match(route,/process\.env\.NODE_ENV !== 'production' && !requireConfigured/);assert.match(route,/MT5_ACCOUNT_INGEST_TOKEN/);
});

test('dashboard heartbeat is computed at read time without changing governance rules',()=>{
 const route=read('app/api/macrolync/accounts/route.ts');assert.match(route,/<=180000\?'ONLINE':'STALE'/);assert.doesNotMatch(route,/from\('macrolinc_governance_rules'\).*update/);
});
test('status endpoint is separately addressable at the required V1 path',()=>{
 assert.match(read('app/api/macrolync/status/route.ts'),/export \{ GET \} from '..\/telemetry\/route'/);
});

test('dashboard presents observational mode and no trade restriction controls',()=>{
 const page=read('app/bridge/page.tsx');
 assert.match(page,/Observational-only operating mode/);
 assert.doesNotMatch(page,/Governance controls|Pause new entries|Save governance rule|type=\"range\"/);
});
test('V1 status ignores stored rule rows and always returns neutral compatibility defaults',()=>{
 const route=read('app/api/macrolync/telemetry/route.ts');
 assert.match(route,/global:\{bias:0,risk_mult:1,pause_entries:false\},overrides:\[\],mode:'OBSERVATIONAL_ONLY'/);
 assert.match(route,/status:410/);
});

test('account dashboard reports observed loss counts without a hard-coded loss ceiling',()=>{
 const page=read('app/accounts/page.tsx');
 const route=read('app/api/v1/mt5-status/route.ts');
 assert.match(page,/TODAY’S REPORTED LOSSES/);
 assert.match(page,/MacroLync does not impose a daily loss limit/);
 assert.doesNotMatch(page,/dailyLossLimit/);
 assert.doesNotMatch(route,/dailyLossLimit/);
});
