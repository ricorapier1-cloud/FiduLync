import { NextResponse } from 'next/server';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { Redis } from '@upstash/redis';
import { consumeGlobalManualRefreshSlot } from '@/lib/macro/manualRefreshThrottle';

export const dynamic = 'force-dynamic';

async function consumeManualForceRefreshSlot(): Promise<'allowed' | 'throttled' | 'unavailable'> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return 'unavailable';

  try {
    return await consumeGlobalManualRefreshSlot(Redis.fromEnv());
  } catch (error) {
    console.warn('Persistent macro refresh throttle unavailable; forced refresh deferred.', error);
    return 'unavailable';
  }
}

export async function GET(request: Request) {
  const forceRefresh = new URL(request.url).searchParams.get('force') === 'true';
  if (forceRefresh) {
    const permission = await consumeManualForceRefreshSlot();
    if (permission !== 'allowed') {
      const unavailable = permission === 'unavailable';
      return NextResponse.json({
        error: unavailable
          ? 'Persistent refresh protection is unavailable; forced refresh has been deferred.'
          : 'Manual macro refresh is throttled. Retry in 60 seconds.',
        forcedRefreshDeferred: true,
      }, {
        status: unavailable ? 503 : 429,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          ...(unavailable ? {} : { 'Retry-After': '60' }),
        },
      });
    }
  }

  // Ordinary reads never depend on the manual-refresh throttle.
  const snapshot = await getMacroSnapshot(forceRefresh);
  return NextResponse.json(snapshot, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
}
