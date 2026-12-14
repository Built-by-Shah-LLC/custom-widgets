import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { requireAdmin } from '@/lib/require-admin';
import { accessForLocation } from '@/lib/ghl/service';
import { submissionFields } from '@/lib/ghl/contacts';
import { ghlFailure, GHL_HEADERS } from '@/lib/ghl/http';
import { isUuid } from '@/lib/write-validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const location = new URL(request.url).searchParams.get('location');
  try {
    if (location) return NextResponse.json({ fields: await submissionFields(await accessForLocation(location), location) }, { headers: GHL_HEADERS });
    const { data, error } = await supabase.from('businesses').select('id,name,ghl_location_id,ghl_submission_field_id').order('name').limit(1000);
    if (error) throw error;
    return NextResponse.json({ businesses: data }, { headers: GHL_HEADERS });
  } catch (error) { return ghlFailure(error); }
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.businessId !== 'string' || !isUuid(body.businessId) ||
      typeof body.locationId !== 'string' || !body.locationId || typeof body.summaryFieldId !== 'string' || !body.summaryFieldId) {
    return NextResponse.json({ error: 'Business, installed sub-account and submission field are required' }, { status: 400 });
  }
  try {
    const fields = await submissionFields(await accessForLocation(body.locationId), body.locationId);
    if (!fields.some(f => f.id === body.summaryFieldId)) return NextResponse.json({ error: 'Choose a contact large-text field from this sub-account' }, { status: 400 });
    const { data, error } = await supabase.from('businesses').update({ ghl_location_id: body.locationId, ghl_submission_field_id: body.summaryFieldId })
      .eq('id', body.businessId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Business not found' }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: GHL_HEADERS });
  } catch (error) { return ghlFailure(error); }
}
