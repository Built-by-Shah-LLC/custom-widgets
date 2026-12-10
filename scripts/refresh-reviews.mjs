import { config } from 'dotenv';
import pg from 'pg';
import { writeFile, appendFile } from 'node:fs/promises';
import { assertTarget } from './lib/review-refresh-policy.mjs';
import { RefreshStore, safeFailure } from './lib/review-refresh-store.mjs';
import { readUsage, runWorker } from './lib/review-refresh-worker.mjs';

config({ path: process.env.REVIEW_REFRESH_ENV_FILE || '.env.local', quiet: true });
const args = new Set(process.argv.slice(2));
const allowed = new Set(['--execute', '--status']);
if ([...args].some(arg => !allowed.has(arg)) || (args.has('--execute') && args.has('--status'))) {
  console.error('Usage: npm run reviews:refresh -- [--execute | --status] (default: read-only preflight)');
  process.exit(1);
}
let client;
let executionId;
const workers = [];
try {
  assertTarget(process.env);
  const maxSeconds = Number(process.env.REVIEW_REFRESH_MAX_SECONDS || 2400);
  const maxRequests = Number(process.env.REVIEW_REFRESH_MAX_REQUESTS || 5000);
  if (!Number.isInteger(maxSeconds) || maxSeconds < 1 || maxSeconds > 14400
    || !Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 5000) {
    throw new Error('Invalid worker limits');
  }
  const connection = { connectionString: process.env.DATABASE_URL,
    // Existing Supabase pooler connections use this TLS configuration in apply-migration.mjs.
    ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 30_000,
    query_timeout: 120_000, application_name: 'bbs-review-refresh' };
  client = new pg.Client(connection);
  await client.connect();
  const store = new RefreshStore(client);
  let result;
  if (args.has('--status')) {
    const latest = (await client.query('select id from review_refresh.runs order by started_at desc limit 1')).rows[0];
    result = latest ? await store.summary(latest.id) : { skipped: 'No refresh runs yet' };
  } else if (args.has('--execute')) {
    if (!await store.acquire()) {
      result = { skipped: 'Another refresh worker holds the database lock' };
    } else {
      const run = await store.getRun();
      if (!run) result = { skipped: 'Next ten-day refresh is not due' };
      else {
        await client.query('update review_refresh.runs set pause_reason=null,worker_started_at=coalesce(worker_started_at,now()),heartbeat_at=now(),dispatch_error=null where id=$1', [run.id]);
        executionId = (await client.query(`insert into review_refresh.executions(run_id,github_run_id,github_attempt,trigger)
          values($1,$2,$3,$4) returning id`, [run.id,process.env.GITHUB_RUN_ID || null,
          process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null,process.env.GITHUB_EVENT_NAME || 'local'])).rows[0].id;
        const stop = new AbortController();
        const concurrency = Math.min(3, maxRequests);
        for (let index = 0; index < concurrency; index++) {
          const worker = new pg.Client(connection);
          workers.push(worker);
          await worker.connect();
        }
        const outcomes = await Promise.allSettled(workers.map((worker, index) => runWorker(new RefreshStore(worker), {
          token: process.env.SCRAPEDO_TOKEN, managedRun: run, maxSeconds,
          stopSignal: stop.signal,
          maxRequests: Math.floor(maxRequests / concurrency) + (index < maxRequests % concurrency ? 1 : 0),
        }).catch(error => { stop.abort(); throw error; })));
        const failed = outcomes.find(outcome => outcome.status === 'rejected');
        if (failed) throw failed.reason;
        await store.finish(run.id);
        result = await store.summary(run.id);
      }
    }
  } else {
    const usage = await readUsage(process.env.SCRAPEDO_TOKEN);
    const counts = (await client.query(`select count(*)::int as businesses,
      sum(total_reviews)::int as reported_reviews,
      sum(greatest(1,ceil(least(coalesce(total_reviews,500),500)/20.0)))::int*10 as baseline_credits,
      count(*) filter(where total_reviews is null)::int as unknown_totals from public.businesses`)).rows[0];
    result = { mode: 'read_only_preflight', project: process.env.REVIEW_REFRESH_PROJECT_REF, usage, ...counts };
  }
  console.log(JSON.stringify(result, null, 2));
  if (process.env.REVIEW_REFRESH_REPORT) await writeFile(process.env.REVIEW_REFRESH_REPORT, JSON.stringify(result, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const statuses = Object.fromEntries(['complete', 'partial', 'failed', 'pending'].map(status =>
      [status, result.jobs?.filter(job => job.status === status).length ?? 0]));
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      `## Review refresh\n\nRun: ${result.run?.id ?? result.skipped ?? result.mode}\n\n` +
      `Status: ${result.run?.status ?? 'no writes'}; credits: ${result.spending?.cycle ?? 0}\n\n` +
      `Business counts: ${JSON.stringify(statuses)}\n\nPause: ${result.run?.pause_reason ?? 'none'}\n`);
  }
  if (result.run?.pause_reason || result.run?.status === 'completed_with_errors') process.exitCode = 2;
} catch (error) {
  console.error(safeFailure(error));
  process.exitCode = 1;
} finally {
  if (executionId) {
    try { await client.query('update review_refresh.executions set finished_at=now(),status=$2 where id=$1',
      [executionId,process.exitCode ? 'failed' : 'completed']); }
    catch { console.error('Could not finalize execution record'); process.exitCode = 1; }
  }
  await Promise.allSettled(workers.map(worker => worker.end()));
  await client?.end();
}
