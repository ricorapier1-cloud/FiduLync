import { NextResponse } from 'next/server';
import { GET as getMacroContextV2 } from '@/app/api/v2/macro-context/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read-only research distribution contract.
 *
 * V2 authenticates and rate-limits the request. This adapter deliberately
 * returns only research_context; execution_clearance is never distributed
 * through this endpoint.
 */
export async function GET(request: Request) {
  const response = await getMacroContextV2(request);
  if (!response.ok) return response;

  let payload: unknown;
  try {
    payload = await response.json() as unknown;
  } catch {
    return NextResponse.json(
      { error: 'Macro research response could not be decoded.' },
      { status: 502, headers },
    );
  }

  if (!isRecord(payload)
    || payload.schema_version !== '2.0.0'
    || typeof payload.generated_at_utc !== 'string'
    || typeof payload.symbol !== 'string'
    || !isRecord(payload.research_context)) {
    return NextResponse.json(
      { error: 'Macro research response failed the V4 distribution contract.' },
      { status: 502, headers },
    );
  }

  const generatedAt = Date.parse(payload.generated_at_utc);
  if (!Number.isFinite(generatedAt)) {
    return NextResponse.json(
      { error: 'Macro research timestamp is invalid.' },
      { status: 502, headers },
    );
  }

  return NextResponse.json({
    schema_version: '4.0.0',
    generated_at_utc: payload.generated_at_utc,
    generated_at_unix: Math.floor(generatedAt / 1000),
    symbol: payload.symbol,
    base: typeof payload.base === 'string' ? payload.base : null,
    quote: typeof payload.quote === 'string' ? payload.quote : null,
    research_context: payload.research_context,
  }, { status: 200, headers });
}
