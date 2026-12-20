import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit } from '@/lib/serverRequestSecurity';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { isAuthorizedMt5AccountRead } from '@/lib/mt5AccountAccess';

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
function sameOrigin(req:Request){const origin=req.headers.get('origin');if(!origin)return false;try{return new URL(origin).origin===new URL(req.url).origin;}catch{return false;}}
async function checkRate(req:Request,scope:string){try{const result=await consumeRequestRateLimit(req,scope,120);return result.allowed?null:invalid('MacroLync bridge rate limit exceeded.',429);}catch(error){console.error('MacroLync bridge rate limiter unavailable:',error);return invalid('Bridge protection service unavailable.',503);}}
function normBias(v: unknown) { return v === -1 || v === 1 ? v : 0; }
function normRisk(v: unknown) { return typeof v === 'number' && Number.isFinite(v) ? Math.max(0,Math.min(1,v)) : 1; }
async function accountFor(login: number, server: string) {
 return getSupabaseAdmin().from('macrolinc_accounts').select('*').eq('account_login',login).eq('broker_server',server).maybeSingle();
}
export async function POST(req: Request) {
 if (!auth(req)) return invalid('Unauthorized bridge request.',401);
 const rate=await checkRate(req,'macrolinc-sidecar-telemetry');if(rate)return rate;
 let body: unknown; try { body = await req.json(); } catch { return invalid('Malformed JSON.'); }
 if (!isObj(body) || body.schema_version !== '1.0' || !Number.isSafeInteger(body.ts) || !num(body.account,1,Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(body.account)
  || typeof body.server !== 'string' || !body.server.trim() || body.server.length > 128
  || typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)
  || !num(body.balance,0,1e15) || !num(body.equity,0,1e15) || !num(body.margin,0,1e15) || !num(body.free_margin,0,1e15)
  || !num(body.total_open_positions,0,100000) || !Number.isInteger(body.total_open_positions)
  || !num(body.total_floating_net,-1e15,1e15) || !Array.isArray(body.eas) || body.eas.length > 256) return invalid('Telemetry payload does not match schema 1.0.');
 const ts = Number(body.ts); const now = Math.floor(Date.now()/1000);
 if (ts < now-180 || ts > now+30) return invalid('Telemetry timestamp is stale or in the future.',422);
 const eas: Obj[] = [];
 for (const item of body.eas) {
  if (!isObj(item) || !Number.isSafeInteger(item.magic) || Number(item.magic)<0 || !num(item.open_positions,0,100000) || !Number.isInteger(item.open_positions)
   || !num(item.open_lots,0,1e8) || !num(item.floating_net,-1e15,1e15) || !num(item.closed_deals_7d,0,100000) || !Number.isInteger(item.closed_deals_7d)
   || !num(item.realized_net_7d,-1e15,1e15) || !num(item.loss_streak,0,100000) || !Number.isInteger(item.loss_streak)
   || !num(item.cooldown_until,0) || !Number.isSafeInteger(item.cooldown_until) || typeof item.sovereign_locked !== 'boolean'
   || !Array.isArray(item.symbols) || item.symbols.length > 64 || !item.symbols.every(s=>typeof s==='string' && /^[A-Za-z0-9._-]{1,32}$/.test(s))) return invalid('One or more EA telemetry entries are malformed.',422);
  eas.push({...item, symbols: [...new Set((item.symbols as string[]).map(s=>s.toUpperCase()))]});
 }
 try {
  const db = getSupabaseAdmin();
  let macro: Obj = { state:'UNAVAILABLE', captured_at_utc:new Date().toISOString() };
  try {
   const snapshot = await getMacroSnapshot();
   macro = { as_of_utc:snapshot.asOf, source:snapshot.source, regime:snapshot.regime, currencies:snapshot.currencies, cot:snapshot.cot,
    catalysts:snapshot.catalysts, cross_asset:snapshot.crossAsset, country_profiles:snapshot.countryProfiles, provider_status:snapshot.providerStatus,
    calendar:{source:snapshot.calendarSource,provider:snapshot.calendarProvider,retrieved_at_utc:snapshot.calendarRetrievedAtUtc,coverage_end_utc:snapshot.calendarCoverageEndUtc,coverage_currencies:snapshot.calendarCoverageCurrencies},
    treasury:snapshot.usTreasury, vix:snapshot.vix, energy_markets:snapshot.energyMarkets, usd_broad_index:snapshot.usdBroadIndex, source_quality:snapshot.source };
  } catch { /* unavailable is explicit, never fabricate a regime */ }
  const {data:accountId,error:ingestError}=await db.rpc('macrolinc_ingest_terminal_telemetry',{p_payload:{...body,eas},p_macro:macro});
  if(ingestError || !accountId) throw ingestError ?? new Error('Atomic telemetry ingest returned no account id.');
  return NextResponse.json({status:'TELEMETRY_ACCEPTED',account_id:accountId,discovered_eas:eas.length,macro_snapshot_state:macro.state ?? 'CAPTURED'},{status:200,headers});
 } catch(error) { console.error('MacroLync sidecar telemetry persistence failed:',error); return invalid('Telemetry could not be durably persisted.',503); }
}
export async function GET(req: Request) {
 if (!auth(req) && !isAuthorizedMt5AccountRead(req)) return invalid('Unauthorized dashboard or bridge request.',401);
 const rate=await checkRate(req,'macrolinc-sidecar-status');if(rate)return rate;
 const url = new URL(req.url); const login = url.searchParams.get('account'); const server = url.searchParams.get('server')?.trim() ?? '';
 if (!login || !/^\d{1,18}$/.test(login) || !server || server.length>128) return invalid('Valid account and server query parameters are required.');
 try {
  const {data:account,error} = await accountFor(Number(login),server); if(error) throw error;
  if(!account) return NextResponse.json({schema_version:'1.0',updated_at:0,global:{bias:0,risk_mult:1,pause_entries:false},overrides:[]},{headers});
  // V1.0 is observational only. Historical rule rows are retained but never returned as execution instructions.
  return NextResponse.json({schema_version:'1.0',updated_at:0,global:{bias:0,risk_mult:1,pause_entries:false},overrides:[],mode:'OBSERVATIONAL_ONLY'},{headers});
 } catch(error) { console.error('MacroLync status read failed:',error); return invalid('Governance status unavailable.',503); }
}
export async function PUT(_req: Request) {
 return NextResponse.json({error:'MacroLync V1.0 is observational only. Governance writes are disabled; telemetry and research remain available.',mode:'OBSERVATIONAL_ONLY'},{status:410,headers});
}
