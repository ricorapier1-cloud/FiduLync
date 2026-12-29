export const BANK_OF_CANADA_FEEDS = {
  POLICY_RATE: 'BOC_POLICY_RATE',
  CPI: 'BOC_CPI',
  BENCHMARK_YIELDS: 'BOC_BENCHMARK_YIELDS',
} as const;

export type BankOfCanadaFeed = typeof BANK_OF_CANADA_FEEDS[keyof typeof BANK_OF_CANADA_FEEDS];

export type BankOfCanadaFeedHealthState = {
  feed: BankOfCanadaFeed;
  lastAttemptedAtUtc: string | null;
  lastSucceededAtUtc: string | null;
  consecutiveFailures: number;
  staleThresholdExceeded: boolean;
  latestObservationDate: string | null;
  lastError: string | null;
};

export function transitionBankOfCanadaFeedHealth(
  previous: BankOfCanadaFeedHealthState,
  attempt: { attemptedAtUtc: string; succeeded: boolean; observationDate?: string | null; staleThresholdExceeded: boolean; error?: string | null },
): BankOfCanadaFeedHealthState {
  return {
    ...previous,
    lastAttemptedAtUtc: attempt.attemptedAtUtc,
    lastSucceededAtUtc: attempt.succeeded ? attempt.attemptedAtUtc : previous.lastSucceededAtUtc,
    consecutiveFailures: attempt.succeeded ? 0 : previous.consecutiveFailures + 1,
    staleThresholdExceeded: attempt.succeeded ? attempt.staleThresholdExceeded : previous.staleThresholdExceeded,
    latestObservationDate: attempt.observationDate ?? previous.latestObservationDate,
    lastError: attempt.succeeded ? null : (attempt.error ?? 'UPSTREAM_REQUEST_FAILED'),
  };
}
