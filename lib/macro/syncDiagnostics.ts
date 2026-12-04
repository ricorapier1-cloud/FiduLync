const SECRET_ENV_PATTERN = /(secret|token|password|api[_-]?key|database[_-]?url|service[_-]?role|supabase|vercel|cron)/i;
const OPTIONAL_CADENCE_COLUMNS = ['observation_date', 'fetched_at_utc', 'cadence'];

export function getSafeErrorMetadata(error: unknown): { error_code: string; error_message: string } {
  const record = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const rawCode = typeof record.code === 'string' ? record.code : '';
  const error_code = /^[A-Za-z0-9_-]{1,32}$/.test(rawCode) ? rawCode : 'UNCLASSIFIED';
  let error_message = typeof record.message === 'string'
    ? record.message
    : error instanceof Error ? error.message : 'An unexpected synchronization error occurred.';

  for (const [name, value] of Object.entries(process.env)) {
    if (SECRET_ENV_PATTERN.test(name) && value) {
      error_message = error_message.split(value).join('[REDACTED]');
    }
  }
  error_message = error_message
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:https?|postgres(?:ql)?):\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(/\b(password|token|secret|api[_-]?key|authorization)\s*[:=]\s*["']?[^,\s;"']+/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

  return { error_code, error_message: error_message || 'An unexpected synchronization error occurred.' };
}

export function isMissingCadenceColumnError(error: unknown): boolean {
  return getMissingCadenceColumn(error) !== null;
}

export function getMissingCadenceColumn(error: unknown): string | null {
  const record = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  const code = typeof record.code === 'string' ? record.code : '';
  const column = OPTIONAL_CADENCE_COLUMNS.find((optionalColumn) => message.includes(optionalColumn));
  return column && (code === '42703' || code === 'PGRST204' || /column|schema cache|field/.test(message))
    ? column
    : null;
}
