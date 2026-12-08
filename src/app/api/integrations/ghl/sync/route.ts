import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { synchronizeLocations } from '@/lib/ghl/service';
import { GHL_HEADERS, ghlFailure, sameOrigin } from '@/lib/ghl/http';

export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) { auth.error.headers.set('Cache-Control', 'private, no-store'); return auth.error; }
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: GHL_HEADERS });
    await synchronizeLocations();
    return NextResponse.json({ ok: true }, { headers: GHL_HEADERS });
  } catch (error) { return ghlFailure(error); }
}
