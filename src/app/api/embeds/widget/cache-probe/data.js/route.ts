import { dangerouslyDeleteByTag } from '@vercel/functions';
import { NO_STORE_HEADERS, publicWidgetDataHeaders } from '@/lib/cache-headers';
import { pageWidgetTiming } from '@/lib/page-widget-timing';

export const dynamic = 'force-dynamic';
const id = '00000000-0000-4000-8000-000000000246';
function enabled() {
  return process.env.VERCEL_ENV === 'preview' && process.env.BBS_CACHE_PROBE === 'true';
}
export async function GET() {
  if (!enabled()) return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
  return new Response(JSON.stringify({ generated: Date.now(), collector: pageWidgetTiming.toString() }), {
    headers: {
      ...publicWidgetDataHeaders(id),
      'Content-Type': 'application/json',
      // Test expiry in seconds using exactly the production header placement.
      'Vercel-CDN-Cache-Control': 'public, max-age=2, stale-while-revalidate=60',
    },
  });
}
export async function POST() {
  if (!enabled()) return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
  // This probe has no database and can delete only its own synthetic tag.
  await dangerouslyDeleteByTag(`widget-${id}`, { revalidationDeadlineSeconds: 0 });
  return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
}
