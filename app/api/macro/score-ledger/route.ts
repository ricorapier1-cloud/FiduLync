import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { G8_PAIRS } from '@/lib/macro/supportedSymbols';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const symbol = params.get('symbol')?.trim().toUpperCase() ?? '';
  if (symbol && !G8_PAIRS.includes(symbol as typeof G8_PAIRS[number])) {
    return NextResponse.json({ error: 'Unsupported macro symbol.' }, { status: 400, headers });
  }
  const requestedDays = Number(params.get('days') ?? 90);
  const requestedLimit = Number(params.get('limit') ?? 90);
  const days = Number.isInteger(requestedDays) ? Math.max(1, Math.min(365, requestedDays)) : 90;
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(365, requestedLimit)) : 90;
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - days);
  try {
    let query = getSupabaseAdmin()
      .from('macrolinc_daily_score_ledger')
      .select('id,score_date,symbol,directional_bias,bias_score,macro_bias_score,conviction_score,macro_regime,confidence,evidence_status,outcome_status,source_as_of_utc')
      .gte('score_date', from.toISOString().slice(0, 10))
      .order('score_date', { ascending: false })
      .order('symbol', { ascending: true })
      .limit(limit);
    if (symbol) query = query.eq('symbol', symbol);
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({
      model_version: 'MACROLYNC_DAILY_SCORE_V1',
      symbol: symbol || null,
      days,
      count: data?.length ?? 0,
      rows: data ?? [],
    }, { status: 200, headers });
  } catch (error) {
    console.error('Daily score ledger read failed:', error instanceof Error ? error.message : 'Unknown database error');
    return NextResponse.json({ error: 'Daily score history is temporarily unavailable.' }, { status: 503, headers });
  }
}
