import { NextResponse } from 'next/server';
import { GET as getMacroContextV1 } from '@/app/api/v1/macro-context/route';
import { buildMacroContextV2 } from '@/lib/macroContextV2';
import type { MacroContextPayload } from '@/types/desk';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const response = await getMacroContextV1(request);
  if (!response.ok) return response;

  const payload = await response.json() as MacroContextPayload;
  if (payload.schema_version !== '1.0.0') {
    return NextResponse.json(
      { error: 'The macro context service returned an unsupported response version.' },
      {
        status: 502,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  }

  return NextResponse.json(buildMacroContextV2(payload), {
    status: 200,
    headers: {
      'Cache-Control': response.headers.get('Cache-Control') ?? 'no-store, max-age=0',
      'X-Content-Type-Options': response.headers.get('X-Content-Type-Options') ?? 'nosniff',
    },
  });
}
