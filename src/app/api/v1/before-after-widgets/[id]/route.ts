import { isUuid, writableError } from '@/lib/write-validation';
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { NO_STORE_HEADERS, cachedPublicJsonHeaders } from '@/lib/cache-headers';
import { requireAdmin } from '@/lib/require-admin';
import {
  publicWidgetNotFound,
  publicWidgetPreflight,
  publicWidgetReadAccess,
  publicWidgetUnavailable,
} from '@/lib/public-widget-access';
import { deletedResponse, jsonSaved, publishEmbedWidgets } from '@/lib/widget-publication';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export function OPTIONS(request: Request) {
  return publicWidgetPreflight(request);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const access = await publicWidgetReadAccess(request);
  if (!access.ok) return access.response;

  const { data, error } = await supabase
    .from('before_after_widgets')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) return publicWidgetUnavailable(access.corsHeaders);
  if (!data) return publicWidgetNotFound(access.corsHeaders);

  return NextResponse.json(data, {
    headers: cachedPublicJsonHeaders(access.corsHeaders, id),
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const validationError = writableError(body, 'before_after_widgets', false);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  // Prevent id tampering
  delete body.id;
  delete body.created_at;

  body.updated_at = new Date().toISOString();
  const { data, error } = await supabase
    .from('before_after_widgets')
    .update(body)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    return NextResponse.json(
      { error: 'Update failed', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return jsonSaved(data, await publishEmbedWidgets(request, [id]));
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const { error } = await supabase
    .from('before_after_widgets')
    .delete()
    .eq('id', id);

  if (error) {
    return NextResponse.json(
      { error: 'Delete failed', message: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return deletedResponse(await publishEmbedWidgets(request, [id]));
}
