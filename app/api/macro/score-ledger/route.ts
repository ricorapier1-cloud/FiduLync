import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { G8_PAIRS } from '@/lib/macro/supportedSymbols';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function validDate(value: string | null): boolean {
  return value === null || /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' :
    typeof value === 'object' ? JSON.stringify(value) : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const symbol = params.get('symbol')?.trim().toUpperCase() ?? '';
  const from = params.get('from');
  const to = params.get('to');
  const format = params.get('format')?.toLowerCase() ?? 'json';
  const kind = params.get('kind')?.toUpperCase() ?? '';
  const recordType = params.get('record_type')?.toUpperCase() ?? 'REAL';
  if (symbol && !G8_PAIRS.includes(symbol as typeof G8_PAIRS[number])) {
    return NextResponse.json({ error: 'Unsupported macro symbol.' }, { status: 400, headers });
  }
  if (!validDate(from) || !validDate(to) || (from && to && from > to)) {
    return NextResponse.json({ error: 'Use valid UTC dates with from <= to.' }, { status: 400, headers });
  }
  if (format !== 'json' && format !== 'csv') {
    return NextResponse.json({ error: 'Supported export formats are json and csv.' }, { status: 400, headers });
  }
  if (recordType !== 'REAL' && recordType !== 'TEST' && recordType !== 'ALL') {
    return NextResponse.json({ error: 'record_type must be REAL, TEST or ALL.' }, { status: 400, headers });
  }
  if (kind && !['DAILY', 'EVENT', 'CORRECTION'].includes(kind)) {
    return NextResponse.json({ error: 'Unsupported snapshot kind.' }, { status: 400, headers });
  }
  const requestedLimit = Number(params.get('limit') ?? 365);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(5000, requestedLimit)) : 365;
  try {
    let query = getSupabaseAdmin()
      .from('macrolinc_daily_score_ledger')
      .select('*')
      .order('snapshot_at_utc', { ascending: false })
      .order('symbol', { ascending: true })
      .limit(limit);
    if (symbol) query = query.eq('symbol', symbol);
    if (from) query = query.gte('score_date', from);
    if (to) query = query.lte('score_date', to);
    if (kind) query = query.eq('snapshot_kind', kind);
    if (recordType !== 'ALL') query = query.eq('record_type', recordType);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data ?? [];
    if (format === 'csv') {
      const columns = ['id','score_date','snapshot_kind','snapshot_key','snapshot_sequence','record_type','snapshot_at_utc','symbol','model_version','total_score','component_breakdown','evidence_grade','coverage_pct','source_mode','source_manifest','pair_price','price_source','price_reference_date','price_retrieved_at_utc','event_id','event_released_at_utc','supersedes_id','correction_reason','generated_at_utc','source_as_of_utc','directional_bias','bias_score','macro_bias_score','conviction_score','macro_regime','confidence','evidence_status','evidence_hash','factors','provenance','outcome_status','outcome_source','outcome_observed_at_utc','outcome_start_price','outcome_end_price','outcome_return_pct','created_at'];
      const csv = [columns.join(','), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))].join('\n');
      return new Response(csv, { status: 200, headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="macrolinc-score-ledger.csv"` } });
    }
    return NextResponse.json({
      schema_version: '3.0',
      model_version: 'MACROLYNC_DAILY_SCORE_V1',
      symbol: symbol || null,
      from_utc: from,
      to_utc: to,
      snapshot_kind: kind || null,
      record_type: recordType,
      count: rows.length,
      rows,
    }, { status: 200, headers });
  } catch (error) {
    console.error('Daily score ledger export failed:', error instanceof Error ? error.message : 'Unknown database error');
    return NextResponse.json({ error: 'Daily score history is temporarily unavailable.' }, { status: 503, headers });
  }
}
