import 'server-only';
import { supabase } from '@/lib/db';
import { GhlError } from './config';
import type { InstalledLocation } from './api';

export interface AgencyConnection {
  connection_id: string; revision: string; app_id: string; company_id: string;
  encrypted_tokens: string; expires_at: string; scopes: string[];
  status: 'connected' | 'refreshing' | 'reconnect_required' | 'revoked';
  refresh_started_at: string | null; connected_at: string; last_synced_at: string | null; needs_sync: boolean;
}
export interface LocationRow { location_id: string; name: string; status: 'installed' | 'pending' | 'uninstalled' }
function check(error: { message: string } | null) {
  if (error) throw new GhlError(error.message.includes('agency_mismatch') ? 'agency_mismatch' : 'storage_unavailable');
}

export const ghlStore = {
  async createState(stateHash: string, browserHash: string, userId: string, expiresAt: string) {
    const cleanup = await supabase.from('ghl_oauth_states').delete().lt('expires_at', new Date().toISOString());
    check(cleanup.error);
    const { error } = await supabase.from('ghl_oauth_states').insert({ state_hash: stateHash, browser_hash: browserHash, user_id: userId, expires_at: expiresAt });
    check(error);
  },
  async consumeState(stateHash: string, browserHash: string, userId: string): Promise<boolean> {
    const { data, error } = await supabase.from('ghl_oauth_states').delete()
      .eq('state_hash', stateHash).eq('browser_hash', browserHash).eq('user_id', userId)
      .gt('expires_at', new Date().toISOString()).select('state_hash');
    check(error); return data?.length === 1;
  },
  async connection(): Promise<AgencyConnection | null> {
    const { data, error } = await supabase.from('ghl_agency_connection').select('*').eq('singleton', 1).maybeSingle();
    check(error); return data as AgencyConnection | null;
  },
  async saveConnection(input: { app: string; company: string; tokens: string; expires: string; scopes: string[]; user: string }) {
    const { data, error } = await supabase.rpc('ghl_save_connection', {
      p_app: input.app, p_company: input.company, p_tokens: input.tokens,
      p_expires: input.expires, p_scopes: input.scopes, p_user: input.user,
    });
    check(error); return data as string;
  },
  async compareUpdate(row: AgencyConnection, values: Partial<AgencyConnection>): Promise<boolean> {
    const { data, error } = await supabase.from('ghl_agency_connection').update(values)
      .eq('connection_id', row.connection_id).eq('revision', row.revision).eq('status', row.status).select('connection_id');
    check(error); return data?.length === 1;
  },
  async locations(connectionId: string): Promise<LocationRow[]> {
    const result: LocationRow[] = [];
    for (let offset = 0; offset < 10000; offset += 500) {
      const { data, error } = await supabase.from('ghl_locations').select('location_id,name,status')
        .eq('connection_id', connectionId).order('name').order('location_id').range(offset, offset + 499);
      check(error); result.push(...(data ?? []) as LocationRow[]);
      if (!data || data.length < 500) return result;
    }
    throw new GhlError('too_many_locations');
  },
  async syncLocations(connectionId: string, started: string, locations: InstalledLocation[]) {
    const { data, error } = await supabase.rpc('ghl_sync_locations', { p_connection: connectionId, p_started: started, p_locations: locations });
    check(error); if (data !== true) throw new GhlError('connection_changed', 409);
  },
  async installEvent(event: { id: string | null; type: string; app: string; company: string | null; location: string | null; time: string | null }) {
    const { data, error } = await supabase.rpc('ghl_install_event', {
      p_id: event.id, p_type: event.type, p_app: event.app, p_company: event.company,
      p_location: event.location, p_time: event.time,
    });
    check(error); return data === true;
  },
};
