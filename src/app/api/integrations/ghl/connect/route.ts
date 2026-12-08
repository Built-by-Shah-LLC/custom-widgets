import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { beginAuthorization, STATE_COOKIE, STATE_TTL_SECONDS } from '@/lib/ghl/service';
import { GHL_HEADERS, ghlFailure, sameOrigin } from '@/lib/ghl/http';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) { auth.error.headers.set('Cache-Control', 'private, no-store'); return auth.error; }
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: GHL_HEADERS });
    const { url, browser } = await beginAuthorization(auth.user.id);
    const response = NextResponse.json({ url }, { headers: GHL_HEADERS });
    response.cookies.set(STATE_COOKIE, browser, { httpOnly: true, secure: true, sameSite: 'lax',
      path: '/api/integrations/ghl', maxAge: STATE_TTL_SECONDS });
    return response;
  } catch (error) { return ghlFailure(error); }
}
