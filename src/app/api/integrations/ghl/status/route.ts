import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { ghlConfig, isGhlConfigured } from '@/lib/ghl/config';
import { ghlStore } from '@/lib/ghl/store';
import { GHL_HEADERS } from '@/lib/ghl/http';
import type { GhlStatus } from '@/lib/ghl/public-status';

export const dynamic = 'force-dynamic';
export async function GET() {
  const auth = await requireAdmin();
  if (auth.error) { auth.error.headers.set('Cache-Control', 'private, no-store'); return auth.error; }
  const json = (value: GhlStatus, status = 200) => NextResponse.json(value, { status, headers: GHL_HEADERS });
  if (!isGhlConfigured()) return json({ state: 'not_configured', locations: [] });
  try {
    const row = await ghlStore.connection();
    if (!row) return json({ state: 'not_connected', locations: [] });
    if (row.app_id !== ghlConfig().appId) return json({ state: 'unavailable', locations: [] });
    const locations = await ghlStore.locations(row.connection_id);
    const state = row.status === 'refreshing' && Date.now() - Date.parse(row.refresh_started_at ?? '') > 120_000
      ? 'reconnect_required' : row.status;
    return json({ state, companyId: row.company_id, connectedAt: row.connected_at,
      lastSyncedAt: row.last_synced_at, needsSync: row.needs_sync,
      locations: locations.map(location => ({ id: location.location_id, name: location.name, status: location.status })) });
  } catch { return json({ state: 'unavailable', locations: [] }, 503); }
}
