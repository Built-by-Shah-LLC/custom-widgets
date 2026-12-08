import { after, NextResponse } from 'next/server';
import { ghlConfig, GhlError } from '@/lib/ghl/config';
import { GHL_HEADERS, ghlFailure } from '@/lib/ghl/http';
import { ghlStore } from '@/lib/ghl/store';
import { synchronizeLocations } from '@/lib/ghl/service';
import { parseInstallEvent, readWebhookBody, verifyWebhook } from '@/lib/ghl/webhook';

export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const config = ghlConfig();
    const body = await readWebhookBody(request);
    if (!verifyWebhook(body, request.headers.get('x-ghl-signature'))) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401, headers: GHL_HEADERS });
    }
    const event = parseInstallEvent(body);
    if (event && event.app !== config.appId) throw new GhlError('wrong_app', 400);
    // Persist deduplication and revocation before acknowledging. Retryable DB failures return 503.
    const changed = event ? await ghlStore.installEvent(event) : false;
    if (changed && event?.location) after(async () => {
      try { await synchronizeLocations(); }
      catch { /* Durable needs_sync flag remains set; next explicit sync or access retries. */ }
    });
    return NextResponse.json({ ok: true }, { headers: GHL_HEADERS });
  } catch (error) { return ghlFailure(error); }
}
