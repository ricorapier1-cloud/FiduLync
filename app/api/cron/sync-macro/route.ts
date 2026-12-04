import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { isForwardCalendarVerified } from '@/lib/macro/calendarGovernance';
import { auditMacroFreshness } from '@/lib/macro/freshnessAudit';
import { persistMacroObservations } from '@/lib/macro/observationPersistence';
import { MACRO_CONTEXT_V1_SCHEMA_VERSION } from '@/types/desk';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const authHeader = req.headers.get('authorization') ?? '';
  const cronSecret = process.env.CRON_SECRET?.trim() ?? '';

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized cron execution' }, { status: 401 });
  }

  const timestamp = new Date().toISOString();

  try {
    const snapshot = await getMacroSnapshot(true);
    const storageConfigured = Boolean(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
    const persistedObservationCount = await persistMacroObservations(snapshot);
    const freshnessAudit = auditMacroFreshness(snapshot);
    const hasLiveMacroData = snapshot.source === 'provider' || snapshot.source === 'partial';
    const hasLiveCalendar = isForwardCalendarVerified(snapshot);
    const provenance = !hasLiveMacroData
      ? 'REFERENCE_FALLBACK'
      : hasLiveCalendar
        ? 'LIVE_PROVIDER'
        : 'LIVE_MACRO_CALENDAR_UNAVAILABLE';
    let status = !hasLiveMacroData
      ? 'degraded'
      : snapshot.source === 'partial' || !hasLiveCalendar
        ? 'partial'
        : 'success';
    if (freshnessAudit.mismatches.length > 0 || !storageConfigured) status = 'partial';
    const selfAudit = {
      macroContextSchemaVersion: MACRO_CONTEXT_V1_SCHEMA_VERSION,
      observationRowsPersisted: persistedObservationCount,
      supabaseStorageConfigured: storageConfigured,
      freshness: freshnessAudit,
    };

    if (!hasLiveMacroData) {
      return NextResponse.json({
        status,
        message: 'No live macro provider data was available; reference values were not represented as live.',
        source: snapshot.source,
        calendarSource: hasLiveCalendar ? 'provider' : 'unavailable',
        calendarProvider: hasLiveCalendar ? snapshot.calendarProvider : null,
        calendarRetrievedAtUtc: hasLiveCalendar ? snapshot.calendarRetrievedAtUtc : null,
        calendarCoverageEndUtc: hasLiveCalendar ? snapshot.calendarCoverageEndUtc : null,
        cotSource: snapshot.cotSource,
        currenciesCount: snapshot.currencies.length,
        provenance,
        selfAudit,
        timestamp,
      }, { status: 503 });
    }

    const partialReasons = [
      snapshot.source === 'partial' ? 'Macro provider coverage is partial.' : null,
      !hasLiveCalendar ? 'Verified 72-hour forward calendar coverage is unavailable.' : null,
      freshnessAudit.mismatches.length ? 'Cadence freshness self-audit found mismatched labels.' : null,
      !storageConfigured ? 'Supabase storage is not configured; no normalized observations were persisted.' : null,
    ].filter((reason): reason is string => reason !== null);
    return NextResponse.json({
      status,
      message: status === 'partial'
        ? `Live macro observations refreshed with caveats: ${partialReasons.join(' ')}`
        : 'Live macro observations refreshed with verified 72-hour forward calendar coverage.',
      source: snapshot.source,
      calendarSource: hasLiveCalendar ? 'provider' : 'unavailable',
      calendarProvider: hasLiveCalendar ? snapshot.calendarProvider : null,
      calendarRetrievedAtUtc: hasLiveCalendar ? snapshot.calendarRetrievedAtUtc : null,
      calendarCoverageEndUtc: hasLiveCalendar ? snapshot.calendarCoverageEndUtc : null,
      cotSource: snapshot.cotSource,
      currenciesCount: snapshot.currencies.length,
      provenance,
      selfAudit,
      timestamp,
    }, { status: 200 });
  } catch (error) {
    console.error('Macro telemetry sync failed:', error);
    return NextResponse.json({
      status: 'error',
      message: 'Macro telemetry synchronization failed.',
      timestamp,
    }, { status: 503 });
  }
}
