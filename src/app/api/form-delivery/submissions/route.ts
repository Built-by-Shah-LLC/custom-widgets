import { after, NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { requireAdmin } from '@/lib/require-admin';
import { isUuid } from '@/lib/write-validation';
import { deliverNextFormSubmission } from '@/lib/form-ghl-delivery';
import { GHL_HEADERS } from '@/lib/ghl/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const form = url.searchParams.get('form') ?? '';
  if (!isUuid(form)) return NextResponse.json({ error: 'Invalid form' }, { status: 400 });
  const page = Math.max(0, Math.min(10000, Number(url.searchParams.get('page')) || 0));
  const { data, error } = await supabase.from('form_submissions')
    .select('id,created_at,summary,form_ghl_deliveries(status,attempts,error_code,contact_id,location_id,delivered_at)')
    .eq('form_widget_id', form).order('created_at', { ascending: false }).order('id', { ascending: false }).range(page * 25, page * 25 + 24);
  if (error) return NextResponse.json({ error: 'Submissions unavailable' }, { status: 503 });
  return NextResponse.json({ submissions: data }, { headers: GHL_HEADERS });
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== 'string' || !isUuid(body.id)) return NextResponse.json({ error: 'Invalid submission' }, { status: 400 });
  // Pending jobs retry automatically. Only terminal failures need resetting;
  // never reset a delivered or leased job and race an in-flight worker.
  const { data, error } = await supabase.from('form_ghl_deliveries')
    .update({ status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString(), error_code: null })
    .eq('submission_id', body.id).eq('status', 'failed').select('submission_id').maybeSingle();
  if (error) return NextResponse.json({ error: 'Retry unavailable' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Only failed deliveries can be retried' }, { status: 409 });
  after(async () => { try { await deliverNextFormSubmission(body.id); } catch { console.warn('[form-delivery] retry remains queued'); } });
  return NextResponse.json({ ok: true }, { headers: GHL_HEADERS });
}
