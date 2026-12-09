import { after, type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { finishAuthorization, STATE_COOKIE, synchronizeLocations } from '@/lib/ghl/service';
import { ghlConfig, GhlError } from '@/lib/ghl/config';
import { GHL_HEADERS, ghlFailure } from '@/lib/ghl/http';
import { GHL_MESSAGES } from '@/lib/ghl/public-status';

export const runtime = 'nodejs';
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (auth.error) { auth.error.headers.set('Cache-Control', 'private, no-store'); return auth.error; }
  let origin: string;
  try { origin = ghlConfig().origin; } catch (error) { return ghlFailure(error); }
  let result = 'connected';
  try {
    const query = request.nextUrl.searchParams;
    if (query.getAll('state').length !== 1 || query.getAll('code').length > 1) throw new GhlError('invalid_state', 400);
    await finishAuthorization(auth.user.id, query.get('state'), request.cookies.get(STATE_COOKIE)?.value,
      query.get('code'), query.has('error'));
    after(async () => {
      try { await synchronizeLocations(); }
      catch { /* Connection remains saved with needs_sync; Refresh accounts retries. */ }
    });
  } catch (error) {
    const code = error instanceof GhlError ? error.code : 'failed';
    result = Object.hasOwn(GHL_MESSAGES, code) ? code : 'failed';
  }
  const response = NextResponse.redirect(new URL(`/settings?ghl=${result}#ghl`, origin), { status: 303, headers: GHL_HEADERS });
  response.cookies.set(STATE_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/integrations/ghl', maxAge: 0 });
  return response;
}
