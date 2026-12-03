export type CotHistoryObservation = { date: string; netContracts: number };

export function parseCotNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function buildCotMarketFilter(markets: readonly string[]): string {
  return markets.map((market) =>
    `market_and_exchange_names = '${market.replaceAll("'", "''")}'`).join(' OR ');
}

export function getTrailingCotStatistics(history: readonly CotHistoryObservation[]) {
  const observationsByDate = new Map<string, number>();
  for (const observation of history) {
    const date = observation.date.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)
      && Number.isFinite(Date.parse(date))
      && new Date(Date.parse(date)).toISOString().slice(0, 10) === date
      && Number.isFinite(observation.netContracts)
      && !observationsByDate.has(date)) {
      observationsByDate.set(date, observation.netContracts);
    }
  }

  const trailing = [...observationsByDate.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .slice(0, 52)
    .map(([, netContracts]) => netContracts);
  if (trailing.length < 52) return { sampleSize: trailing.length, percentile: null };

  const latest = trailing[0];
  const below = trailing.filter((value) => value < latest).length;
  const equal = trailing.filter((value) => value === latest).length;
  return {
    sampleSize: trailing.length,
    percentile: Math.round(((below + equal / 2) / trailing.length) * 100),
  };
}
