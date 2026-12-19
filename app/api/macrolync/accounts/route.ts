import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { consumeRequestRateLimit } from '@/lib/serverRequestSecurity';
export const runtime='nodejs'; export const dynamic='force-dynamic';
export async function GET(request:Request){
 const expected=(process.env.MACROLYNC_BRIDGE_TOKEN||process.env.MT5_ACCOUNT_INGEST_TOKEN||'').trim();
 if(!expected)return NextResponse.json({error:'Configure MACROLYNC_BRIDGE_TOKEN before exposing private account telemetry.'},{status:503});
 try{const rate=await consumeRequestRateLimit(request,'macrolinc-sidecar-dashboard',60);if(!rate.allowed)return NextResponse.json({error:'Dashboard refresh rate limit exceeded.'},{status:429,headers:{'Retry-After':String(rate.retryAfterSeconds)}});}catch(error){console.error('MacroLync dashboard rate limiter unavailable:',error);return NextResponse.json({error:'Dashboard protection service unavailable.'},{status:503});}
 if(expected){const h=request.headers.get('authorization')??'';const got=h.startsWith('Bearer ')?h.slice(7).trim():'';const a=Buffer.from(got),b=Buffer.from(expected);if(!a.length||a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({error:'Unauthorized'},{status:401});}
 try{
  const db=getSupabaseAdmin();
  const {data:accounts,error}=await db.from('macrolinc_accounts').select('*').order('last_seen_at',{ascending:false}).limit(100);
  if(error)throw error;
  const ids=(accounts??[]).map(a=>a.id);
  const [{data:eas,error:eaError},{data:snapshots,error:snapError}]=await Promise.all([
   ids.length?db.from('macrolinc_ea_instances').select('*').in('account_id',ids).order('magic'):Promise.resolve({data:[],error:null}),
   ids.length?db.from('macrolinc_telemetry_snapshots').select('account_id,ts,equity,floating_net,total_open_positions,macro_regime_snapshot').in('account_id',ids).order('ts',{ascending:false}).limit(500):Promise.resolve({data:[],error:null})
  ]);
  if(eaError||snapError)throw eaError??snapError;
  const now=Date.now();
  return NextResponse.json({generated_at:new Date(now).toISOString(),accounts:(accounts??[]).map(a=>({...a,heartbeat_state:now-Date.parse(a.last_seen_at)<=180000?'ONLINE':'STALE',eas:(eas??[]).filter(e=>e.account_id===a.id),snapshots:(snapshots??[]).filter(s=>s.account_id===a.id).slice(0,100)}))},{headers:{'Cache-Control':'no-store'}});
 }catch(error){console.error('MacroLync dashboard data unavailable:',error);return NextResponse.json({error:'Account telemetry unavailable.'},{status:503});}
}