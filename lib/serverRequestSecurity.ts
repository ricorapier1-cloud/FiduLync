import 'server-only';

import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/serverSupabase';

export type BoundedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; error: string };

export async function readBoundedJson(request: Request, maxBytes: number): Promise<BoundedJsonResult> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: 'Payload too large.' };
  }
  if (!request.body) return { ok: false, status: 400, error: 'Missing JSON payload.' };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: 'Payload too large.' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Could not read JSON payload.' };
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
}

export async function consumeRequestRateLimit(
  request: Request,
  scope: string,
  limit: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const trustedIp = request.headers.get('x-real-ip')?.trim() || 'unknown';
  const keyHash = createHash('sha256').update(scope + ':' + trustedIp).digest('hex');
  const { data, error } = await getSupabaseAdmin().rpc('consume_api_rate_limit', {
    p_key_hash: keyHash,
    p_limit: limit,
    p_window_seconds: 60,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object') throw new Error('Rate-limit service returned an invalid response.');
  const result = data as Record<string, unknown>;
  return {
    allowed: result.allowed === true,
    retryAfterSeconds: Number.isInteger(result.retry_after_seconds)
      ? Math.max(1, Number(result.retry_after_seconds))
      : 60,
  };
}
