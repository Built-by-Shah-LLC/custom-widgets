import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
let db: PGlite;
const migration = readFileSync(resolve('supabase/migrations/20261214125211_form_ghl_delivery.sql'), 'utf8');
const form = '00000000-0000-0000-0000-000000000001';
const business = '00000000-0000-0000-0000-000000000002';
const request = '00000000-0000-0000-0000-000000000003';
const revision = '2026-12-14T12:00:00Z';
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    create table public.businesses(id uuid primary key);
    create table public.form_widgets(id uuid primary key,updated_at timestamptz);
    create table public.form_submissions(id uuid primary key default gen_random_uuid(),form_widget_id uuid not null references public.form_widgets(id) on delete cascade,answers jsonb not null,meta jsonb,created_at timestamptz default now());
    alter table public.form_widgets enable row level security;
    alter table public.form_submissions enable row level security;
    grant all on public.businesses to service_role;
    grant select on public.form_widgets to anon,authenticated;
    create policy "Public read form_widgets" on public.form_widgets for select using (true);`);
  await db.exec(migration);
}, 30000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('reset role; truncate public.form_ghl_deliveries,public.form_submissions,public.form_widgets,public.businesses; set role service_role;');
  await db.query('insert into public.businesses(id,ghl_location_id,ghl_submission_field_id) values($1,\'shop\',\'summary\')', [business]);
  await db.query('insert into public.form_widgets(id,business_id,published,updated_at) values($1,$2,true,$3)', [form,business,revision]);
});
async function accept(answers = { email: 'test@example.invalid' }, location = 'shop', rev = revision) {
  return (await db.query<{ receipt: { id: string; duplicate: boolean } }>(
    'select public.form_accept_submission($1,$2,$3,$4,$5,$6,$7,$8,$9) as receipt',
    [form,request,JSON.stringify(answers),'{}','[]',JSON.stringify({locationId:location}),rev,location,'summary'])).rows[0].receipt;
}
it('atomically persists a lead and destination; duplicate retries retain one row and one job', async () => {
  const first = await accept();
  expect(first.duplicate).toBe(false);
  expect(await accept()).toEqual({ id: first.id, duplicate: true });
  expect((await db.query('select * from public.form_ghl_deliveries')).rows).toHaveLength(1);
  await expect(accept({ email: 'different@example.invalid' })).rejects.toThrow('request_conflict');
  await db.query('update public.businesses set ghl_location_id=\'other\' where id=$1',[business]);
  expect((await db.query<{ location_id: string }>('select location_id from public.form_ghl_deliveries')).rows[0].location_id).toBe('shop');
});
it('rejects stale, draft or mismatched destination without accepting a lead', async () => {
  await expect(accept(undefined,'other')).rejects.toThrow('form_unavailable');
  await expect(accept(undefined,'shop','2026-12-13T12:00:00Z')).rejects.toThrow('form_unavailable');
  await db.query('update public.form_widgets set published=false where id=$1',[form]);
  await expect(accept()).rejects.toThrow('form_unavailable');
  expect((await db.query('select * from public.form_submissions')).rows).toHaveLength(0);
});
it('leases work exclusively, recovers interrupted workers and stops after eight attempts', async () => {
  await accept();
  const first = await db.query<{ lease_id: string }>('select * from public.form_claim_delivery()');
  expect(first.rows).toHaveLength(1);
  expect((await db.query('select * from public.form_claim_delivery()')).rows).toHaveLength(0);
  await db.exec("update public.form_ghl_deliveries set lease_until=now()-interval '1 minute'");
  const recovered = await db.query<{ lease_id: string; attempts: number }>('select * from public.form_claim_delivery()');
  expect(recovered.rows[0].lease_id).not.toBe(first.rows[0].lease_id);
  expect(recovered.rows[0].attempts).toBe(2);
  await db.exec("update public.form_ghl_deliveries set attempts=8,lease_until=now()-interval '1 minute'");
  expect((await db.query('select * from public.form_claim_delivery()')).rows).toHaveLength(0);
  expect((await db.query<{ status: string }>('select status from public.form_ghl_deliveries')).rows[0].status).toBe('failed');
});
it('denies browser-role access and preserves accepted leads when deleting a form', async () => {
  await accept();
  await expect(db.query('delete from public.form_widgets where id=$1',[form])).rejects.toThrow('foreign key');
  for (const role of ['anon','authenticated']) {
    await db.exec(`reset role; set role ${role};`);
    await expect(db.query('select * from public.form_widgets')).rejects.toThrow('permission denied');
    await expect(db.query('select * from public.form_ghl_deliveries')).rejects.toThrow('permission denied');
    await expect(db.query('select * from public.form_claim_delivery()')).rejects.toThrow('permission denied');
    await expect(accept()).rejects.toThrow('permission denied');
  }
});
it('migration replay keeps the captured lead and queue intact', async () => {
  const receipt = await accept();
  await db.exec('reset role'); await db.exec(migration); await db.exec('set role service_role');
  expect(await accept()).toEqual({ ...receipt, duplicate: true });
});
