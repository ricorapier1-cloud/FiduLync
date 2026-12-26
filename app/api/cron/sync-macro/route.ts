import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { isForwardCalendarVerified } from '@/lib/macro/calendarGovernance';
import { auditMacroFreshness } from '@/lib/macro/freshnessAudit';
import { persistMacroObservations } from '@/lib/macro/observationPersistence';
import { createTestCorrectionLink, deriveEcbReferencePairPrices, persistDailyMacroScores } from '@/lib/macro/dailyScoreLedger';
import { persistMaturedScoreOutcomes } from '@/lib/macro/scoreOutcomes';
import { getSafeErrorMetadata } from '@/lib/macro/syncDiagnostics';
import { MACRO_CONTEXT_V1_SCHEMA_VERSION } from '@/types/desk';

export const dynamic = 'force-dynamic';

function getCronInvocationEvidence(req: Request, invokedAtUtc: string) {
  const userAgent = req.headers.get('user-agent') ?? '';
  return {
    invoked_at_utc: invokedAtUtc,
    vercel_cron_user_agent: userAgent.includes('vercel-cron/1.0'),
    schedule: req.headers.get('x-vercel-cron-schedule'),
  };
}

export async function GET(req: Request) {
  const timestamp = new Date().toISOString();
  const cronInvocation = getCronInvocationEvidence(req, timestamp);
  const authHeader = req.headers.get('authorization') ?? '';
  const cronSecret = process.env.CRON_SECRET?.trim() ?? '';

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    console.warn('Macro telemetry cron authorization rejected:', JSON.stringify(cronInvocation));
    return NextResponse.json({ error: 'Unauthorized cron execution' }, { status: 401 });
  }

  console.info('Macro telemetry cron invocation:', JSON.stringify(cronInvocation));
  let failed_stage = 'provider_snapshot';
  let snapshot: Awaited<ReturnType<typeof getMacroSnapshot>> | null = null;
  let persistence: Awaited<ReturnType<typeof persistMacroObservations>> | null = null;
  let dailyScoreLedger: Awaited<ReturnType<typeof persistDailyMacroScores>> | null = null;
  let scoreOutcomes: Awaited<ReturnType<typeof persistMaturedScoreOutcomes>> | null = null;
  let providerStatus: Array<Record<string, unknown>> = [];
  try {
    snapshot = await getMacroSnapshot(true);
    const storageConfigured = Boolean(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
    failed_stage = 'observation_persistence';
    persistence = await persistMacroObservations(snapshot);
    failed_stage = 'daily_score_ledger';
    const scoreSnapshotAtUtc = snapshot.asOf;
    const referencePrices = deriveEcbReferencePairPrices(snapshot, scoreSnapshotAtUtc);
    dailyScoreLedger = await persistDailyMacroScores(snapshot, new Date(scoreSnapshotAtUtc), referencePrices);
    console.info('Macro score publication result:', JSON.stringify({
      ...cronInvocation,
      publication_status: dailyScoreLedger.status,
      score_date: dailyScoreLedger.scoreDate,
      attempted_rows: dailyScoreLedger.attemptedRows,
      inserted_rows: dailyScoreLedger.insertedRows,
      reason: dailyScoreLedger.reason ?? null,
    }));
    failed_stage = 'score_outcomes';
    scoreOutcomes = storageConfigured
      ? await persistMaturedScoreOutcomes()
      : { status: 'skipped', eligibleSnapshots: 0, attemptedOutcomes: 0, insertedOutcomes: 0, reason: 'SUPABASE_SERVER_STORAGE_NOT_CONFIGURED' };
    failed_stage = 'freshness_audit';
    const freshnessAudit = auditMacroFreshness(snapshot);
    const persistenceByProvider = new Map(persistence.providers.map((provider) => [provider.provider, provider]));
    providerStatus = (snapshot.providerStatus ?? []).map((provider) => {
      const providerPersistence = persistenceByProvider.get(provider.name);
      return {
        name: provider.name,
        status: provider.status,
        latest_observation_date: provider.latestObservationDate ?? null,
        latency_ms: provider.latencyMs,
        observation_persistence: providerPersistence ?? { status: 'no_observations', persisted_rows: 0 },
      };
    });
    for (const provider of persistence.providers) {
      if (!providerStatus.some((item) => item.name === provider.provider)) {
        providerStatus.push({
          name: provider.provider,
          observation_persistence: provider,
        });
      }
    }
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
    if (freshnessAudit.mismatches.length > 0 || !storageConfigured || persistence.providers.some((provider) => provider.status === 'degraded') || persistence.schemaFallbackUsed || dailyScoreLedger.status === 'degraded' || scoreOutcomes.status === 'degraded') status = 'partial';
    const selfAudit = {
      macroContextSchemaVersion: MACRO_CONTEXT_V1_SCHEMA_VERSION,
      observationRowsAttempted: persistence.attemptedRows,
      observationRowsPersisted: persistence.persistedRows,
      observationPersistenceSchemaFallbackUsed: persistence.schemaFallbackUsed,
      dailyScoreLedger,
      scoreOutcomes,
      supabaseStorageConfigured: storageConfigured,
      freshness: freshnessAudit,
    };

    if (!hasLiveMacroData) {
      const error_code = 'NO_LIVE_PROVIDER_DATA';
      const error_message = 'No live macro provider data was available; reference values were not represented as live.';
      console.error('Macro telemetry sync degraded:', JSON.stringify({
        failed_stage: 'provider_snapshot',
        error_code,
        error_message,
        provider_status: providerStatus,
      }));
      return NextResponse.json({
        status,
        cron_invocation: cronInvocation,
        failed_stage: 'provider_snapshot',
        error_code,
        error_message,
        message: error_message,
        source: snapshot.source,
        calendarSource: hasLiveCalendar ? 'provider' : 'unavailable',
        calendarProvider: hasLiveCalendar ? snapshot.calendarProvider : null,
        calendarRetrievedAtUtc: hasLiveCalendar ? snapshot.calendarRetrievedAtUtc : null,
        calendarCoverageEndUtc: hasLiveCalendar ? snapshot.calendarCoverageEndUtc : null,
        cotSource: snapshot.cotSource,
        currenciesCount: snapshot.currencies.length,
        provenance,
        provider_status: providerStatus,
        selfAudit,
        timestamp,
      }, { status: 503 });
    }

    const failedProviders = persistence.providers.filter((provider) => provider.status === 'degraded');
    if (persistence.attemptedRows > 0 && persistence.persistedRows === 0 && failedProviders.length > 0) {
      failed_stage = 'observation_persistence';
      const firstFailure = failedProviders[0];
      console.error('Macro telemetry persistence unavailable:', JSON.stringify({
        failed_stage,
        error_code: firstFailure.error_code ?? 'PERSISTENCE_FAILED',
        error_message: firstFailure.error_message ?? 'Provider observation persistence failed.',
        provider_status: providerStatus,
      }));
      return NextResponse.json({
        status: 'error',
        cron_invocation: cronInvocation,
        failed_stage,
        error_code: firstFailure.error_code ?? 'PERSISTENCE_FAILED',
        error_message: firstFailure.error_message ?? 'Provider observation persistence failed.',
        message: 'Live provider data was fetched, but no normalized observations could be persisted.',
        source: snapshot.source,
        provider_status: providerStatus,
        selfAudit: {
          macroContextSchemaVersion: MACRO_CONTEXT_V1_SCHEMA_VERSION,
          observationRowsAttempted: persistence.attemptedRows,
          observationRowsPersisted: persistence.persistedRows,
          observationPersistenceSchemaFallbackUsed: persistence.schemaFallbackUsed,
          supabaseStorageConfigured: storageConfigured,
        },
        timestamp,
      }, { status: 503 });
    }

    const partialReasons = [
      snapshot.source === 'partial' ? 'Macro provider coverage is partial.' : null,
      !hasLiveCalendar ? 'Verified 72-hour forward calendar coverage is unavailable.' : null,
      freshnessAudit.mismatches.length ? 'Cadence freshness self-audit found mismatched labels.' : null,
      failedProviders.length ? `${failedProviders.length} provider observation batch(es) could not be persisted.` : null,
      persistence.schemaFallbackUsed ? 'Cadence metadata columns are unavailable; observations were persisted using the legacy schema.' : null,
      !storageConfigured ? 'Supabase storage is not configured; no normalized observations were persisted.' : null,
      dailyScoreLedger.status === 'degraded' ? 'Daily score ledger persistence is degraded.' : null,
      dailyScoreLedger.status === 'skipped' ? 'Daily score ledger was skipped because no live provider snapshot was available.' : null,
      scoreOutcomes.status === 'degraded' ? 'Forward score outcome persistence is degraded.' : null,
    ].filter((reason): reason is string => reason !== null);
    return NextResponse.json({
      status,
      cron_invocation: cronInvocation,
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
      provider_status: providerStatus,
      selfAudit: { ...selfAudit, dailyScoreLedger },
      timestamp,
    }, { status: 200 });
  } catch (error) {
    const metadata = getSafeErrorMetadata(error);
    console.error('Macro telemetry sync failed:', JSON.stringify({
      cron_invocation: cronInvocation,
      failed_stage,
      ...metadata,
      provider_status: providerStatus,
    }));
    return NextResponse.json({
      status: 'error',
      cron_invocation: cronInvocation,
      failed_stage,
      ...metadata,
      provider_status: providerStatus,
      message: 'Macro telemetry synchronization failed.',
      ...(persistence ? {
        selfAudit: {
          macroContextSchemaVersion: MACRO_CONTEXT_V1_SCHEMA_VERSION,
          observationRowsAttempted: persistence.attemptedRows,
          observationRowsPersisted: persistence.persistedRows,
          observationPersistenceSchemaFallbackUsed: persistence.schemaFallbackUsed,
        },
      } : {}),
      timestamp,
    }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const authHeader = req.headers.get('authorization') ?? '';
  const cronSecret = process.env.CRON_SECRET?.trim() ?? '';
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized test snapshot request' }, { status: 401 });
  }

  try {
    const snapshot = await getMacroSnapshot(true);
    const scoreSnapshotAtUtc = snapshot.asOf;
    const referencePrices = deriveEcbReferencePairPrices(snapshot, scoreSnapshotAtUtc);
    const result = await persistDailyMacroScores(snapshot, new Date(scoreSnapshotAtUtc), {
      ...referencePrices,
      recordType: 'TEST',
    });
    const correctionVerification = result.status === 'persisted'
      ? await createTestCorrectionLink(new Date(scoreSnapshotAtUtc))
      : { status: 'unavailable' as const, originalId: null, correctionId: null, originalUnchanged: false, reason: 'TEST_SNAPSHOT_NOT_PERSISTED' };
    const status = result.status === 'persisted' && correctionVerification.status === 'verified' ? 200 : 503;
    return NextResponse.json({
      status: status === 200 ? 'verified' : result.status,
      record_type: 'TEST',
      excluded_from_real_analysis: true,
      price_source: Object.keys(referencePrices.pairPriceEvidence).length ? 'FRANKFURTER_ECB_REFERENCE' : null,
      price_status: Object.keys(referencePrices.pairPriceEvidence).length ? 'AVAILABLE' : 'UNAVAILABLE',
      price_reference_dates: [...new Set(Object.values(referencePrices.pairPriceEvidence)
        .map((item) => item.referenceDate).filter((value): value is string => typeof value === 'string'))],
      result,
      correction_verification: correctionVerification,
      timestamp_utc: scoreSnapshotAtUtc,
    }, { status });
  } catch (error) {
    console.error('Macro score TEST snapshot failed:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ status: 'error', record_type: 'TEST', message: 'TEST snapshot could not be persisted.' }, { status: 503 });
  }
}
