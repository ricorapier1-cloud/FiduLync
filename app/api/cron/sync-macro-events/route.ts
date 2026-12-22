import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { isForwardCalendarVerified } from '@/lib/macro/calendarGovernance';
import { persistTierOneEventSnapshots } from '@/lib/macro/dailyScoreLedger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization') ?? '';
  const cronSecret = process.env.CRON_SECRET?.trim() ?? '';

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized cron execution' }, { status: 401 });
  }

  try {
    const snapshot = await getMacroSnapshot(true);
    if (!isForwardCalendarVerified(snapshot)) {
      return NextResponse.json({
        status: 'skipped',
        reason: 'CALENDAR_UNVERIFIED_OR_FORWARD_COVERAGE_INSUFFICIENT',
        calendarSource: snapshot.calendarSource,
        calendarRetrievedAtUtc: snapshot.calendarRetrievedAtUtc ?? null,
        snapshotTimestampUtc: snapshot.asOf || null,
      }, { status: 200 });
    }

    const result = await persistTierOneEventSnapshots(snapshot);
    return NextResponse.json({
      status: result.status,
      calendarSource: snapshot.calendarSource,
      calendarProvider: snapshot.calendarProvider ?? null,
      calendarRetrievedAtUtc: snapshot.calendarRetrievedAtUtc ?? null,
      snapshotTimestampUtc: snapshot.asOf,
      result,
    }, { status: result.status === 'degraded' ? 503 : 200 });
  } catch (error) {
    console.error('MacroLync Tier-1 event snapshot failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({
      status: 'degraded',
      error: 'TIER1_EVENT_SNAPSHOT_FAILED',
    }, { status: 503 });
  }
}
