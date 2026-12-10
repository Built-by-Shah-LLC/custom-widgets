import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { requireAdmin } from '@/lib/require-admin';
import { UUID } from '@/lib/refresh-history';
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const { id } = await context.params;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!UUID.test(id))
    return NextResponse.json(
      { error: 'Invalid business' },
      { status: 400, headers },
    );
  const { data, error } = await supabase
    .from('businesses')
    .select('reviews_last_synced_at')
    .eq('id', id)
    .maybeSingle();
  if (error)
    return NextResponse.json(
      { error: 'Could not load refresh date' },
      { status: 503, headers },
    );
  if (!data)
    return NextResponse.json(
      { error: 'Business not found' },
      { status: 404, headers },
    );
  return NextResponse.json(
    { last_successful_at: data.reviews_last_synced_at },
    { headers },
  );
}
