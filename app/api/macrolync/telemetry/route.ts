import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getMacroSnapshot } from '@/lib/macroEngine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' };
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
function auth(req: Request, requireConfigured = false) {
 const expected = (process.env.MACROLYNC_BRIDGE_TOKEN || process.env.MT5_ACCOUNT_INGEST_TOKEN || '').trim();
 if (!expected) return process.env.NODE_ENV !== 'production' && !requireConfigured; // Local bootstrap only; production requires a configured token.
 const h = (req.headers.get('authorization') ?? '').trim();
 const got = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
 const a = Buffer.from(got), b = Buffer.from(expected);
 return a.length === b.length && a.length > 0 && timingSafeEqual(a,b);
}
const num = (v: unknown, min = -Number.MAX_VALUE, max = Number.MAX_VALUE) =>
 typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function invalid(message: string, status = 400) { return NextResponse.json({ error: message }, { status, headers }); }
function normBias(v: unknown) { return v === -1 || v === 1 ? v : 0; }
function normRisk(v: unknown) { return typeof v === 'number' && Number.isFinite(v) ? Math.max(0,Math.min(1,v)) : 1; }
async function accountFor(login: number, server: string) {
 return getSupabaseAdmin().from('macrolinc_accounts').select('*').eq('account_login',login).eq('broker_server',server).maybeSingle();
}
export async function POST(req: Request) {
 if (!auth(req)) return invalid('Unauthorized bridge request.',401);
 let body: unknown; try { body = await req.json(); } catch { return invalid('Malformed JSON.'); }
 if (!isObj(body) || body.schema_version !== '1.0' || !Number.isSafeInteger(body.ts) || !num(body.account,1,Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(body.account)
  || typeof body.server !== 'string' || !body.server.trim() || body.server.length > 128
  || typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)
  || !num(body.balance,0) || !num(body.equity,0) || !num(body.margin,0) || !num(body.free_margin,0)
  || !num(body.total_open_positions,0,100000) || !Number.isInteger(body.total_open_positions)
  || !num(body.total_floating_net) || !Array.isArray(body.eas) || body.eas.length > 256) return invalid('Telemetry payload does not match schema 1.0.');
 const ts = Number(body.ts); const now = Math.floor(Date.now()/1000);
 if (ts < now-180 || ts > now+30) return invalid('Telemetry timestamp is stale or in the future.',422);
 const eas: Obj[] = [];
 for (const item of body.eas) {
  if (!isObj(item) || !Number.isSafeInteger(item.magic) || Number(item.magic)<0 || !num(item.open_positions,0,100000) || !Number.isInteger(item.open_positions)
   || !num(item.open_lots,0) || !num(item.floating_net) || !num(item.closed_deals_7d,0,100000) || !Number.isInteger(item.closed_deals_7d)
   || !num(item.realized_net_7d) || !num(item.loss_streak,0,100000) || !Number.isInteger(item.loss_streak)
   || !num(item.cooldown_until,0) || !Number.isSafeInteger(item.cooldown_until) || typeof item.sovereign_locked !== 'boolean'
   || !Array.isArray(item.symbols) || item.symbols.length > 64 || !item.symbols.every(s=>typeof s==='string' && /^[A-Za-z0-9._-]{1,32}$/.test(s))) return invalid('One or more EA telemetry entries are malformed.',422);
  eas.push({...item, symbols: [...new Set((item.symbols as string[]).map(s=>s.toUpperCase()))]});
 }
 try {
  const db = getSupabaseAdmin();
  const {data: account,error: accountError} = await db.from('macrolinc_accounts').upsert({
   account_login: body.account, broker_server: body.server.trim(), currency: body.currency,
   balance: body.balance, equity: body.equity, margin: body.margin, free_margin: body.free_margin,
   total_open_positions: body.total_open_positions, total_floating_net: body.total_floating_net,
   last_seen_at: new Date(ts*1000).toISOString(), updated_at: new Date().toISOString()
  },{onConflict:'account_login,broker_server'}).select('id').single();
  if (accountError || !account) throw accountError ?? new Error('Account upsert returned no row.');
  for (const ea of eas) {
   const {error} = await db.from('macrolinc_ea_instances').upsert({
    account_id:account.id, magic:ea.magic, symbols:ea.symbols, open_positions:ea.open_positions, open_lots:ea.open_lots,
    floating_net:ea.floating_net, closed_deals_7d:ea.closed_deals_7d, realized_net_7d:ea.realized_net_7d,
    loss_streak:ea.loss_streak, cooldown_until:ea.cooldown_until, sovereign_locked:ea.sovereign_locked,
    last_seen_at:new Date(ts*1000).toISOString(), updated_at:new Date().toISOString()
   },{onConflict:'account_id,magic'});
   if(error) throw error;
  }
  let macro: Obj = { state:'UNAVAILABLE', captured_at_utc:new Date().toISOString() };
  try {
   const snapshot = await getMacroSnapshot();
   macro = { as_of_utc:snapshot.asOf, regime:snapshot.regime, currencies:snapshot.currencies, catalysts:snapshot.catalysts,
    vix:snapshot.vix, source_quality:'CURRENT_MACRO_SNAPSHOT' };
  } catch { /* unavailable is explicit, never fabricate a regime */ }
  const {error:snapshotError}=await db.from('macrolinc_telemetry_snapshots').insert({
   account_id:account.id, ts, balance:body.balance, equity:body.equity, floating_net:body.total_floating_net,
   total_open_positions:body.total_open_positions, eas_payload:eas, macro_regime_snapshot:macro
  });
  if(snapshotError) throw snapshotError;
  return NextResponse.json({status:'TELEMETRY_ACCEPTED',account_id:account.id,discovered_eas:eas.length,macro_snapshot_state:macro.state ?? 'CAPTURED'},{status:200,headers});
 } catch(error) { console.error('MacroLync sidecar telemetry persistence failed:',error); return invalid('Telemetry could not be durably persisted.',503); }
}
export async function GET(req: Request) {
 if (!auth(req)) return invalid('Unauthorized bridge request.',401);
 const url = new URL(req.url); const login = url.searchParams.get('account'); const server = url.searchParams.get('server')?.trim() ?? '';
 if (!login || !/^\d{1,18}$/.test(login) || !server || server.length>128) return invalid('Valid account and server query parameters are required.');
 try {
  const {data:account,error} = await accountFor(Number(login),server); if(error) throw error;
  if(!account) return NextResponse.json({schema_version:'1.0',updated_at:0,global:{bias:0,risk_mult:1,pause_entries:false},overrides:[]},{headers});
  const {data:rules,error:ruleError}=await getSupabaseAdmin().from('macrolinc_governance_rules').select('magic,symbol,bias,risk_mult,pause_entries,updated_at').eq('account_id',account.id);
  if(ruleError) throw ruleError;
  const globalRule=(rules??[]).find(r=>r.magic===null && r.symbol===null);
  const overrides=(rules??[]).filter(r=>r!==globalRule).map(r=>({magic:r.magic,symbol:r.symbol,bias:normBias(r.bias),risk_mult:normRisk(Number(r.risk_mult)),pause_entries:Boolean(r.pause_entries)}));
  const updatedAt=Math.max(0,...(rules??[]).map(r=>Math.floor(Date.parse(r.updated_at)/1000)||0));
  return NextResponse.json({schema_version:'1.0',updated_at:updatedAt,global:{bias:normBias(globalRule?.bias),risk_mult:normRisk(globalRule?Number(globalRule.risk_mult):1),pause_entries:Boolean(globalRule?.pause_entries)},overrides},{headers});
 } catch(error) { console.error('MacroLync status read failed:',error); return invalid('Governance status unavailable.',503); }
}
export async function PUT(req: Request) {
 if (!auth(req, true)) return invalid('Unauthorized bridge request.',401);
 let body: unknown; try {body=await req.json();}catch{return invalid('Malformed JSON.');}
 if(!isObj(body)||!num(body.account,1,Number.MAX_SAFE_INTEGER)||!Number.isSafeInteger(body.account)||typeof body.server!=='string'
  || !body.server.trim() || (body.magic!==null && body.magic!==undefined && (!Number.isSafeInteger(body.magic)||Number(body.magic)<0))
  || (body.symbol!==null && body.symbol!==undefined && (typeof body.symbol!=='string'||!/^[A-Za-z0-9._-]{1,32}$/.test(body.symbol)))
  || ![-1,0,1].includes(body.bias as number) || !num(body.risk_mult,0,1) || typeof body.pause_entries!=='boolean'
  || ((body.pause_entries===true || body.risk_mult===0) && body.confirm_dangerous!==true)) return invalid('Invalid rule or missing explicit confirmation for pause/zero-risk.',422);
 try {
  const {data:account,error}=await accountFor(body.account as number,(body.server as string).trim()); if(error)throw error;
  if(!account)return invalid('Account must send its first telemetry snapshot before rules can be added.',404);
  const magic=body.magic??null, symbol=body.symbol?String(body.symbol).toUpperCase():null;
  const {error:writeError}=await getSupabaseAdmin().from('macrolinc_governance_rules').upsert({
   account_id:account.id,magic,symbol,bias:body.bias,risk_mult:body.risk_mult,pause_entries:body.pause_entries,updated_at:new Date().toISOString()
  },{onConflict:'account_id,magic,symbol'});
  // Expression-based unique index is not a PostgREST conflict target; use delete+insert transaction-free only after exact scope lookup.
  if(writeError) {
   const db=getSupabaseAdmin();
   let q=db.from('macrolinc_governance_rules').select('id').eq('account_id',account.id);
   q=magic===null?q.is('magic',null):q.eq('magic',magic);
   q=symbol===null?q.is('symbol',null):q.eq('symbol',symbol);
   const {data:existing,error:readError}=await q.maybeSingle(); if(readError)throw readError;
   if(existing){const {error:e}=await db.from('macrolinc_governance_rules').update({bias:body.bias,risk_mult:body.risk_mult,pause_entries:body.pause_entries,updated_at:new Date().toISOString()}).eq('id',existing.id);if(e)throw e;}
   else {const {error:e}=await db.from('macrolinc_governance_rules').insert({account_id:account.id,magic,symbol,bias:body.bias,risk_mult:body.risk_mult,pause_entries:body.pause_entries});if(e)throw e;}
  }
  return NextResponse.json({status:'RULE_SAVED'});
 }catch(error){console.error('MacroLync governance rule write failed:',error);return invalid('Governance rule could not be saved.',503);}
}
