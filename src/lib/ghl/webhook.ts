import 'server-only';
import { verify } from 'node:crypto';
import { GhlError } from './config';

// Official HighLevel Ed25519 keys, verified 2026-12-08. Rotation is 2026-12-21 07:30 UTC.
// https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/
const NEW_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=\n-----END PUBLIC KEY-----';
const OLD_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=\n-----END PUBLIC KEY-----';
export function signingKeys(now = Date.now()) {
  return now < Date.parse('2026-12-21T07:30:00Z') ? [NEW_KEY, OLD_KEY] : [NEW_KEY];
}
export function verifyWebhook(body: Buffer, signature: string | null, keys = signingKeys()): boolean {
  if (!signature || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  return keys.some(key => {
    try { return verify(null, body, key, Buffer.from(signature, 'base64')); } catch { return false; }
  });
}

export async function readWebhookBody(request: Request): Promise<Buffer> {
  const limit = 64 * 1024;
  if (Number(request.headers.get('content-length')) > limit) throw new GhlError('payload_too_large', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new GhlError('invalid_payload', 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) { await reader.cancel(); throw new GhlError('payload_too_large', 413); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export function parseInstallEvent(body: Buffer) {
  let event: Record<string, unknown>;
  try { event = JSON.parse(body.toString('utf8')); } catch { throw new GhlError('invalid_payload', 400); }
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new GhlError('invalid_payload', 400);
  if (event.type !== 'INSTALL' && event.type !== 'UNINSTALL') return null;
  const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,200}$/.test(value);
  // AppUninstall omits installType; future-location installs can omit companyId.
  // Older documented payloads also omit the envelope ID/time. Such notifications
  // are applied conservatively at receipt time; they never grant location access.
  const location = event.locationId ?? null;
  const company = event.companyId ?? null;
  const id = event.webhookId ?? null;
  const time = event.timestamp === undefined ? null : typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : NaN;
  if (!validId(event.appId) || (company !== null && !validId(company)) ||
      (location !== null && !validId(location)) || (!company && !location) ||
      (id !== null && !validId(id)) ||
      (event.installType !== undefined && event.installType !== (location ? 'Location' : 'Company')) ||
      (time !== null && (!Number.isFinite(time) || time > Date.now() + 300_000))) throw new GhlError('invalid_payload', 400);
  return { id: id as string | null, type: event.type, app: event.appId,
    company: company as string | null, location: location as string | null,
    time: time === null ? null : new Date(time).toISOString() };
}
