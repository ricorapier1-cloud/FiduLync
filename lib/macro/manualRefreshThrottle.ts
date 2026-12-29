export type GlobalRefreshThrottleResult = 'allowed' | 'throttled' | 'unavailable';

type GlobalThrottleStore = {
  set(
    key: string,
    value: string,
    options: { nx: true; ex: number },
  ): Promise<string | null>;
};

/**
 * Consume the single globally shared manual-refresh slot.
 * Missing or failing persistent storage is unavailable, never permission.
 */
export async function consumeGlobalManualRefreshSlot(
  store: GlobalThrottleStore | null,
): Promise<GlobalRefreshThrottleResult> {
  if (!store) return 'unavailable';
  try {
    const result = await store.set('macro:manual-force-refresh:v1', '1', { nx: true, ex: 60 });
    return result === 'OK' ? 'allowed' : 'throttled';
  } catch {
    return 'unavailable';
  }
}
