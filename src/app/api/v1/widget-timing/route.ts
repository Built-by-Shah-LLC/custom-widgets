import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import {
  AllowedDomainsUnavailableError,
  getAllowedDomains,
  getRequestOrigin,
  isOriginAllowed,
} from '@/lib/domain-utils';
import { clientIp, createRateLimiter } from '@/lib/rate-limit';
import { parseTimingBatch, timingHostMatchesCaller } from '@/lib/widget-timing';

export const dynamic = 'force-dynamic';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const rateLimited = createRateLimiter({
  windowMs: RATE_WINDOW_MS,
  maxHits: RATE_MAX,
});

function noStore(status: number, body?: Record<string, string>) {
  if (body) {
    return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
  }
  return new NextResponse(null, { status, headers: NO_STORE_HEADERS });
}

/**
 * Public (rate-limited) intake for embed load timings.
 * Host must be on the allowed-domains list; no session required.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  if (rateLimited(ip)) {
    return noStore(429, { error: 'Too many requests' });
  }

  let body: unknown;
  try {
    // Bound actual bytes, including chunked bodies without Content-Length.
    const reader = request.body?.getReader();
    if (!reader) return noStore(400, { error: 'Missing body' });
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 48000) {
        await reader.cancel();
        return noStore(413, { error: 'Body too large' });
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder().decode(bytes);
    body = JSON.parse(text);
  } catch {
    return noStore(400, { error: 'Invalid JSON' });
  }

  const batch = parseTimingBatch(body);
  if (!batch) return noStore(400, { error: 'Invalid input' });
  const { host, rows } = batch;

  let allowedDomains: string[];
  try {
    allowedDomains = await getAllowedDomains();
  } catch (error) {
    if (error instanceof AllowedDomainsUnavailableError) {
      return noStore(503, { error: 'Widget access policy unavailable' });
    }
    throw error;
  }

  // The body host must be the caller, and that caller must be allowlisted.
  const caller = getRequestOrigin(request);
  if (
    !timingHostMatchesCaller(host, caller) ||
    !isOriginAllowed(caller, allowedDomains)
  ) {
    return noStore(403, { error: 'Host not allowed' });
  }

  const { error } = await supabase.from('widget_load_timings').insert(rows);

  if (error) {
    return noStore(500, { error: 'Failed to store timing' });
  }

  return noStore(204);
}
