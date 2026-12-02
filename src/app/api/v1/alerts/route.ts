import { clientIp, createRateLimiter } from '@/lib/rate-limit';
import { createHash } from 'node:crypto';
import { getAllowedDomains, isOriginAllowed } from '@/lib/domain-utils';
import { NextResponse } from 'next/server';
import { reportCritical } from '@/lib/alerts';
import { requireAdmin } from '@/lib/require-admin';

export const dynamic = 'force-dynamic';

const rateLimited = createRateLimiter({ windowMs: 60_000, maxHits: 10 });

/**
 * Public (rate-limited) intake for client/embed catastrophic failures.
 * Admin sessions bypass the size/severity checks less strictly but still
 * go through reportCritical. Never emails routine 401/403 noise — callers
 * must only POST true critical events.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  const hasAuth = /(?:^|;\s*)sb-[^=]+-auth-token(?:\.\d+)?=/.test(request.headers.get('cookie') ?? '');
  const isAdmin = hasAuth && !(await requireAdmin()).error;
  const origin = request.headers.get('origin');
  if (!isAdmin) {
    try {
      if (!origin || (origin !== new URL(request.url).origin && !isOriginAllowed(origin, await getAllowedDomains()))) {
        return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 });
      }
    } catch { return NextResponse.json({ error: 'Access policy unavailable' }, { status: 503 }); }
  }

  if (!isAdmin && rateLimited(ip)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  let body: {
    title?: string;
    message?: string;
    fingerprint?: string;
    meta?: Record<string, unknown>;
    severity?: string;
  };

  try {
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    if (reader) while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); return NextResponse.json({ error: 'Body too large' }, { status: 413 }); }
      chunks.push(value);
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || typeof body.title !== 'string' || typeof body.message !== 'string') return NextResponse.json({ error: 'Invalid alert' }, { status: 400 });
  if (Buffer.byteLength(JSON.stringify(body.meta ?? {})) > 2048) return NextResponse.json({ error: 'Metadata too large' }, { status: 413 });
  const title = body.title.trim().slice(0, 200);
  const message = (body.message ?? '').trim().slice(0, 4000);
  if (!title || !message) {
    return NextResponse.json(
      { error: 'title and message are required' },
      { status: 400 }
    );
  }

  // Public callers may only report critical severity.
  if (!isAdmin && body.severity && body.severity !== 'critical') {
    return NextResponse.json({ error: 'Invalid severity' }, { status: 400 });
  }

  const result = await reportCritical({
    title,
    message,
    fingerprint: isAdmin && typeof body.fingerprint === 'string' ? body.fingerprint.slice(0, 120) : createHash('sha256').update(JSON.stringify([origin ? new URL(origin).hostname : '', title, message.slice(0, 200)])).digest('hex'),
    meta: {
      ...(body.meta ?? {}),
      source: isAdmin ? 'admin-client' : 'public-client',
      ip,
    },
  });

  return NextResponse.json(isAdmin ? result : {}, { status: 202, headers: origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' } : { 'Cache-Control': 'no-store' } });
}

export async function OPTIONS(request: Request) {
  const origin = request.headers.get('origin');
  try {
    if (!origin || (origin !== new URL(request.url).origin && !isOriginAllowed(origin, await getAllowedDomains()))) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin', 'Cache-Control': 'no-store',
    } });
  } catch { return new Response(null, { status: 503 }); }
}
