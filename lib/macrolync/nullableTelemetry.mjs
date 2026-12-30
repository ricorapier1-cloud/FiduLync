export function isValidCooldownUntil(value) {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
}

export function isValidSovereignLocked(value) {
  return value === null || typeof value === 'boolean';
}
