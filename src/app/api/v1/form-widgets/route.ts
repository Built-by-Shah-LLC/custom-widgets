import { formWriteError } from '@/lib/webhook-safety';
import { formPublicationError } from '@/lib/form-publication-validation';
import { writableError } from '@/lib/write-validation';
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import { requireAdmin } from '@/lib/require-admin';
import { jsonSaved, publishEmbedWidgets } from '@/lib/widget-publication';

export const maxDuration = 60;

// Creates a form widget (used by the home-page modal for "Create New" and
// duplicate).
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const validationError = writableError(body, 'form_widgets', true);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  const formError = await formWriteError(body);
  if (formError) return NextResponse.json({ error: formError }, { status: 400 });
  const publicationError = await formPublicationError(body);
  if (publicationError) return NextResponse.json({ error: publicationError }, { status: 400 });
  body.store_submissions = true;

  // Never trust client-supplied identity fields
  delete body.id;
  delete body.created_at;
  delete body.updated_at;

  body.updated_at = new Date().toISOString();
  const { data, error } = await supabase
    .from('form_widgets')
    .insert(body)
    .select()
    .single();

  if (error) {
    const migrationMissing = error.message.includes('relation "form_widgets" does not exist');
    return NextResponse.json(
      {
        error: 'Create failed',
        message: migrationMissing
          ? 'Database migration 017_form_widgets.sql has not been applied.'
          : error.message,
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return jsonSaved(data, await publishEmbedWidgets(request, [data.id]), 201);
}
