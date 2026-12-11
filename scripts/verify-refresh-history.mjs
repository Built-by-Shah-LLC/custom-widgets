// Authorized, rollback-only integration checks. No provider requests or GitHub dispatches.
import { config } from 'dotenv';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
config({
  path: process.env.REVIEW_REFRESH_ENV_FILE || '.env.local',
  quiet: true,
});
const db = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 30000,
});
await db.connect();
try {
  await db.query('BEGIN');
  await db.query(
    "set local lock_timeout='10s'; set local statement_timeout='30s'",
  );
  const migration = await readFile(
    new URL(
      '../supabase/migrations/20261210095742_review_refresh_history.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await db.query(migration.replace(/^BEGIN;/, '').replace(/COMMIT;\s*$/, ''));
  const safeUpdateMigration = await readFile(
    new URL(
      '../supabase/migrations/20261211094047_review_refresh_request_safe_update.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await db.query(
    safeUpdateMigration.replace(/^BEGIN;/m, '').replace(/COMMIT;\s*$/, ''),
  );
  // Match PostgREST's session protection when the test database permits it.
  // Production also requires a real API/button check: direct SQL alone misses
  // session-preloaded extensions on the authenticator role.
  if (process.env.REVIEW_REFRESH_TEST_SAFEUPDATE === 'true') {
    await db.query("LOAD 'safeupdate'");
  }
  const privileges = (
    await db.query(`select has_function_privilege('anon','public.review_refresh_history(uuid,text,text,text,timestamptz,timestamptz,jsonb,integer)','execute') anon,
 has_function_privilege('authenticated','public.review_refresh_request(uuid)','execute') authenticated,
 has_schema_privilege('anon','review_refresh','usage') schema`)
  ).rows[0];
  assert.deepEqual(privileges, {
    anon: false,
    authenticated: false,
    schema: false,
  });
  const run = (
    await db.query(
      "insert into review_refresh.runs(status,credit_limit,finished_at) values('completed',50000,now()) returning id",
    )
  ).rows[0].id;
  // Same names and dates exercise the UUID tie-breaker, not offset pagination.
  await db.query(
    `insert into review_refresh.jobs(run_id,business_id,business_name,status,target,completed_at)
 select $1,gen_random_uuid(),'History test A & B',case when n%3=0 then 'partial' else 'complete' end,500,now() from generate_series(1,62)n`,
    [run],
  );
  await db.query(
    `update review_refresh.jobs set image_failures=2 where run_id=$1 and status='complete'`,
    [run],
  );
  await db.query('SET LOCAL ROLE service_role');
  const page = async (cursor = null, status = '', search = '') =>
    (
      await db.query(
        "select public.review_refresh_history($1,$2,$3,'',null,null,$4,25) data",
        [run, search, status, cursor],
      )
    ).rows[0].data;
  const a = await page(),
    b = await page(a.next_cursor),
    c = await page(b.next_cursor);
  assert.equal(a.items.length, 25);
  assert.equal(b.items.length, 25);
  assert.equal(c.items.length, 12);
  assert.equal(c.next_cursor, null);
  assert.equal(
    new Set([...a.items, ...b.items, ...c.items].map((x) => x.id)).size,
    62,
  );
  assert.equal((await page(null, 'partial')).items.length, 20);
  assert.equal((await page(null, 'warnings')).items.length, 25);
  assert.equal((await page(null, '', 'A & B')).items.length, 25);
  assert.equal((await page(null, '', '%')).items.length, 0);
  assert.equal(
    (
      await db.query(
        'select public.review_refresh_history(gen_random_uuid()) data',
      )
    ).rows[0].data,
    null,
  );
  const first = (
    await db.query(
      'select public.review_refresh_request(gen_random_uuid()) data',
    )
  ).rows[0].data;
  const second = (
    await db.query(
      'select public.review_refresh_request(gen_random_uuid()) data',
    )
  ).rows[0].data;
  assert.equal(first.run_id, second.run_id);
  assert.equal(second.should_dispatch, false);
  await db.query('select public.review_refresh_dispatch_result($1,$2,$3)', [
    first.run_id,
    first.dispatch_token,
    'Simulated failure',
  ]);
  assert.equal(
    (
      await db.query(
        'select dispatch_error from review_refresh.runs where id=$1',
        [first.run_id],
      )
    ).rows[0].dispatch_error,
    'Simulated failure',
  );
  console.log(
    'PASS: migration, private permissions, service-role RPCs, 3-page pagination, tied names, filters, literal search, missing run, request deduplication and dispatch receipt.',
  );
} finally {
  await db.query('ROLLBACK');
  await db.end();
  console.log('All integration-test changes rolled back.');
}
