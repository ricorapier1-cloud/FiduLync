/**
 * ECB reference prices are admissible only when the reference date is prior
 * to the snapshot's UTC date and the rate was retrieved no later than the
 * snapshot itself. This prevents same-day publication lookahead.
 */
export function isAdmissibleEcbReferencePrice(
  referenceDate: string | null | undefined,
  retrievedAtUtc: string | null | undefined,
  snapshotAtUtc: string,
): boolean {
  if (!referenceDate || !retrievedAtUtc || !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) return false;

  const referenceTime = Date.parse(`${referenceDate}T00:00:00.000Z`);
  const snapshotTime = Date.parse(snapshotAtUtc);
  const retrievedTime = Date.parse(retrievedAtUtc);
  if (!Number.isFinite(referenceTime) || !Number.isFinite(snapshotTime) || !Number.isFinite(retrievedTime)) return false;
  if (new Date(referenceTime).toISOString().slice(0, 10) !== referenceDate) return false;

  const snapshotDate = new Date(snapshotTime).toISOString().slice(0, 10);
  return referenceDate < snapshotDate && retrievedTime <= snapshotTime;
}
