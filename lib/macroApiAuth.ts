import { createHash, timingSafeEqual } from 'node:crypto';

export type MacroApiClientIdentity = {
  clientId: string;
  rateLimitKey: string;
  accountKey: string | null;
};

function safeEqual(candidate: string, expected: string): boolean {
  const left = Buffer.from(candidate, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

function parseClientKeys(raw: string | undefined): Array<{ clientId: string; token: string; accountKey: string | null }> | null {
  if (!raw?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

  const entries = Object.entries(parsed as Record<string, unknown>);
  const seenTokens = new Set<string>();
  const clients: Array<{ clientId: string; token: string; accountKey: string | null }> = [];
  for (const [clientId, value] of entries) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(clientId)
      || clientId.toLowerCase() === 'legacy') return null;

    const token = typeof value === 'string'
      ? value
      : typeof value === 'object' && value !== null && !Array.isArray(value)
        && typeof (value as Record<string, unknown>).token === 'string'
        ? (value as Record<string, unknown>).token as string
        : null;
    const rawAccountKey = typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>).account_key
      : null;
    const accountKey = rawAccountKey === undefined || rawAccountKey === null
      ? null
      : typeof rawAccountKey === 'string' && /^[a-f0-9]{64}$/.test(rawAccountKey)
        ? rawAccountKey
        : undefined;
    if (!token || token.length < 32 || token.trim() !== valueTokenTrim(token)
      || accountKey === undefined) return null;

    const tokenHash = createHash('sha256').update(token).digest('hex');
    if (seenTokens.has(tokenHash)) return null;
    seenTokens.add(tokenHash);
    clients.push({ clientId, token, accountKey });
  }
  return clients;
}

/**
 * Resolves identity exclusively from a server-side credential match.
 * Caller-supplied client IDs are deliberately not accepted.
 */
export function authenticateMacroApiClient(
  candidate: string,
  clientKeysJson: string | undefined,
  legacyToken: string | undefined,
): MacroApiClientIdentity | null {
  const normalized = candidate.trim();
  if (!normalized) return null;

  const clients = parseClientKeys(clientKeysJson);
  if (!clients) return null;

  const matches: Array<{ clientId: string; token: string; accountKey: string | null }> = [];
  for (const client of clients) {
    if (safeEqual(normalized, client.token)) matches.push(client);
  }

  const legacy = legacyToken?.trim();
  if (legacy && legacy.length >= 32 && safeEqual(normalized, legacy)) {
    matches.push({ clientId: 'legacy', token: legacy, accountKey: null });
  }

  // Ambiguous credentials are a configuration error, not an identity guess.
  if (matches.length !== 1) return null;
  const match = matches[0];
  const digest = createHash('sha256').update(match.token).digest('hex').slice(0, 16);
  return {
    clientId: match.clientId,
    rateLimitKey: `macro-ea:${match.clientId}:${digest}`,
    accountKey: match.accountKey,
  };
}
