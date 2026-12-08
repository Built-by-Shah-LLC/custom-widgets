import 'server-only';
import { NextResponse } from 'next/server';
import { GhlError, ghlConfig } from './config';
import { GHL_MESSAGES } from './public-status';

export const GHL_HEADERS = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
export function sameOrigin(request: Request): boolean {
  return request.headers.get('origin') === ghlConfig().origin;
}
export function ghlFailure(error: unknown) {
  const code = error instanceof GhlError ? error.code : 'failed';
  return NextResponse.json({ error: GHL_MESSAGES[code] ?? GHL_MESSAGES.failed }, {
    status: error instanceof GhlError ? error.status : 503, headers: GHL_HEADERS,
  });
}
