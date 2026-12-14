import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { deliverNextFormSubmission } from '@/lib/form-ghl-delivery';
export const maxDuration = 60;
export async function POST(request: Request) {
  const secret = process.env.FORM_DELIVERY_WORKER_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || secret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    // One provider attempt per invocation; location authorization may refresh
    // tokens and paginate inventory. Never exceed the platform execution budget.
    const processed = await deliverNextFormSubmission();
    return NextResponse.json({ processed }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ error: 'Queue unavailable' }, { status: 503 }); }
}
