import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Actual PostgreSQL in memory: no network, Supabase credentials, or live writes.
let db: PGlite;
const user = '00000000-0000-0000-0000-000000000001';
const epoch = Date.now() - 3600000;
const migration = readFileSync(resolve('supabase/migrations/20261208123107_ghl_agency_oauth.sql'), 'utf8');
const time = (minute: number) => new Date(epoch + minute * 60000).toISOString();
async function save(company = 'company') {
  const result = await db.query<{ id: string }>(
    'select public.ghl_save_connection($1,$2,$3,$4,$5,$6) as id',
    ['app', company, 'encrypted', time(59), ['oauth.write'], user]);
  return result.rows[0].id;
}
async function sync(id: string, minute: number, locations = [{ id: 'shop', name: 'Body Shop' }]) {
  return (await db.query<{ ok: boolean }>('select public.ghl_sync_locations($1,$2,$3) as ok',
    [id, time(minute), JSON.stringify(locations)])).rows[0].ok;
}
async function event(id: string | null, type: string, location: string | null, minute: number | null, company: string | null = 'company') {
  return (await db.query<{ ok: boolean }>('select public.ghl_install_event($1,$2,$3,$4,$5,$6) as ok',
    [id, type, 'app', company, location, minute === null ? null : time(minute)])).rows[0].ok;
}
async function connection() { return (await db.query<{ status: string; encrypted_tokens: string; needs_sync: boolean }>('select * from public.ghl_agency_connection')).rows[0]; }
async function shop() { return (await db.query<{ status: string }>('select * from public.ghl_locations where location_id = $1', ['shop'])).rows[0]; }

beforeAll(async () => {
  db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;');
  await db.exec(migration);
}, 30000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('reset role; truncate public.ghl_oauth_states, public.ghl_agency_connection, public.ghl_locations, public.ghl_install_events; set role service_role;');
});

describe('GHL migration on PostgreSQL', () => {
  it('reapplies without losing credentials, state, accounts, or deduplication records', async () => {
    const id = await save();
    await db.query('update public.ghl_agency_connection set connected_at=$1,last_event_at=$1', [time(0)]);
    await sync(id, 1);
    await event('install-event', 'INSTALL', 'shop', 2);
    await db.query('insert into public.ghl_oauth_states values ($1,$2,$3,now()+interval \'10 minutes\')', ['statehash', 'browserhash', user]);
    const tables = ['ghl_agency_connection', 'ghl_locations', 'ghl_install_events', 'ghl_oauth_states'];
    const snapshots = await Promise.all(tables.map(table => db.query(`select * from public.${table}`)));
    await db.exec('reset role');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec('set role service_role');
    for (let i = 0; i < tables.length; i++) {
      expect((await db.query(`select * from public.${tables[i]}`)).rows).toEqual(snapshots[i].rows);
    }
    expect(await event('install-event', 'INSTALL', 'shop', 2)).toBe(false);
    await db.exec('set role authenticated');
    await expect(connection()).rejects.toThrow('permission denied');
    await expect(save()).rejects.toThrow('permission denied');
  });
  it('repeated reconciliation leaves one row per account with unchanged authorization', async () => {
    const id = await save();
    await sync(id, 1);
    await sync(id, 1);
    await sync(id, 2);
    expect((await db.query('select location_id,status from public.ghl_locations')).rows)
      .toEqual([{ location_id: 'shop', status: 'installed' }]);
  });
  it('denies browser roles table access and function execution, even with default public grants', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      for (const table of ['ghl_oauth_states', 'ghl_agency_connection', 'ghl_locations', 'ghl_install_events']) {
        await expect(db.query(`select * from public.${table}`)).rejects.toThrow('permission denied');
        const rls = await db.query<{ relrowsecurity: boolean }>('select relrowsecurity from pg_class where relname = $1', [table]);
        expect(rls.rows[0].relrowsecurity).toBe(true);
      }
      await expect(save()).rejects.toThrow('permission denied');
      await expect(event('x', 'UNINSTALL', null, 10)).rejects.toThrow('permission denied');
    }
  });
  it('consumes state only once and only for the correct user/browser before expiry', async () => {
    await db.query('insert into public.ghl_oauth_states values ($1,$2,$3,now()+interval \'10 minutes\')', ['statehash', 'browserhash', user]);
    const consume = (browser: string) => db.query('delete from public.ghl_oauth_states where state_hash=$1 and browser_hash=$2 and user_id=$3 and expires_at>now() returning state_hash', ['statehash', browser, user]);
    expect((await consume('wrongbrowser')).rows).toHaveLength(0);
    expect((await consume('browserhash')).rows).toHaveLength(1);
    expect((await consume('browserhash')).rows).toHaveLength(0);
  });
  it('pins the agency and invalidates the old connection epoch on reconnect', async () => {
    const old = await save();
    await expect(save('another-agency')).rejects.toThrow('agency_mismatch');
    const fresh = await save();
    expect(fresh).not.toBe(old);
    expect(await sync(old, 10)).toBe(false);
    expect(await sync(fresh, 10)).toBe(true);
  });
  it('allows only one compare-and-swap refresh owner', async () => {
    await save();
    const acquire = () => db.query("update public.ghl_agency_connection set status='refreshing', refresh_started_at=now() where status='connected' returning connection_id");
    expect((await acquire()).rows).toHaveLength(1);
    expect((await acquire()).rows).toHaveLength(0);
  });
  it('preserves a newer uninstall against stale snapshots and duplicate deliveries', async () => {
    const id = await save();
    await db.query('update public.ghl_agency_connection set connected_at=$1,last_event_at=$1', [time(0)]);
    await sync(id, 1);
    expect(await event('remove', 'UNINSTALL', 'shop', 3)).toBe(true);
    expect(await event('remove', 'UNINSTALL', 'shop', 3)).toBe(false);
    await sync(id, 2);
    expect((await shop()).status).toBe('uninstalled');
    expect((await connection()).needs_sync).toBe(true);
    await sync(id, 4, []);
    await sync(id, 2);
    expect((await shop()).status).toBe('uninstalled');
  });
  it('verifies future-location installs through the agency list before authorizing', async () => {
    const id = await save();
    expect(await event(null, 'INSTALL', 'shop', null, null)).toBe(true);
    expect(await shop()).toBeUndefined();
    expect((await connection()).needs_sync).toBe(true);
    await sync(id, 59);
    expect((await shop()).status).toBe('installed');
  });
  it('revokes the agency despite newer location events and cannot revive it by syncing', async () => {
    const id = await save();
    await db.query('update public.ghl_agency_connection set connected_at=$1,last_event_at=$1', [time(0)]);
    await sync(id, 1);
    await event('install', 'INSTALL', 'shop', 5);
    await event('agency-remove', 'UNINSTALL', null, 4);
    expect(await connection()).toMatchObject({ status: 'revoked', encrypted_tokens: '' });
    expect(await sync(id, 6)).toBe(false);
    expect((await shop()).status).toBe('uninstalled');
    expect(await event('late-install', 'INSTALL', 'shop', 6)).toBe(false);
  });
  it('ignores another agency and pre-consent events, and accepts minimal signed uninstall payloads', async () => {
    await save();
    expect(await event('foreign', 'UNINSTALL', null, null, 'another')).toBe(false);
    expect(await event('old', 'UNINSTALL', null, 0)).toBe(false);
    expect((await connection()).status).toBe('connected');
    expect(await event(null, 'UNINSTALL', null, null)).toBe(true);
    expect((await connection()).status).toBe('revoked');
  });
});
