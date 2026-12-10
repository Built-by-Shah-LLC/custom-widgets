import { randomUUID } from 'node:crypto';
import { LIMITS, BudgetPause, pageDecision, assertBudget, refreshTarget } from './review-refresh-policy.mjs';

export class RefreshStore {
  constructor(client) { this.db = client; this.owner = randomUUID(); }

  async transaction(work) {
    await this.db.query('BEGIN');
    try {
      const result = await work();
      await this.db.query('COMMIT');
      return result;
    } catch (error) {
      await this.db.query('ROLLBACK');
      throw error;
    }
  }

  async acquire() {
    // Session lock spans requests and database transactions. Transaction pooling is rejected by the CLI.
    return (await this.db.query('select pg_try_advisory_lock(184702, 10) as locked')).rows[0].locked;
  }

  async getRun() {
    const active = (await this.db.query("select * from review_refresh.runs where status = 'running'")).rows[0];
    if (active) return active;
    return this.transaction(async () => {
      const due = (await this.db.query('select next_cycle_at <= now() as due from review_refresh.schedule for update')).rows[0]?.due;
      // The admin may have created a cycle while this worker waited for the lock.
      const queued = (await this.db.query("select * from review_refresh.runs where status='running'")).rows[0];
      if (queued) return queued;
      if (!due) return null;
      const run = (await this.db.query('insert into review_refresh.runs(credit_limit) values ($1) returning *', [LIMITS.cycleCredits])).rows[0];
      await this.db.query(`insert into review_refresh.jobs(run_id, business_id, business_name, target)
        select $1, id, name, least(coalesce(total_reviews,500),500) from public.businesses`, [run.id]);
      // Completion never shifts the cadence; unfinished work is resumed before opening another cycle.
      await this.db.query("update review_refresh.schedule set next_cycle_at = $1::timestamptz + interval '10 days'", [run.started_at]);
      return run;
    });
  }

  async nextJob(runId) {
    await this.db.query(`update review_refresh.jobs j set status='failed',error='Business was deleted',completed_at=now(),updated_at=now()
      where run_id=$1 and status='pending' and not exists(select 1 from public.businesses b where b.id=j.business_id)`, [runId]);
    return (await this.db.query(`with candidate as (
      select run_id,business_id from review_refresh.jobs where run_id=$1 and status='pending'
      and (lease_until is null or lease_until < now())
      order by (terminal_status is null),updated_at,business_id for update skip locked limit 1
    ), claimed as (
      update review_refresh.jobs j set lease_owner=$2,lease_until=now()+interval '15 minutes',started_at=coalesce(j.started_at,now())
      from candidate c where j.run_id=c.run_id and j.business_id=c.business_id returning j.*
    ) select j.*,b.place_id,b.scrapedo_data_id,b.name from claimed j
      join public.businesses b on b.id=j.business_id`, [runId, this.owner])).rows[0];
  }

  async release(job) {
    await this.db.query(`update review_refresh.jobs set lease_owner=null,lease_until=null
      where run_id=$1 and business_id=$2 and lease_owner=$3`, [job.run_id, job.business_id, this.owner]);
  }

  async renew(job) {
    const result = await this.db.query(`update review_refresh.jobs set lease_until=now()+interval '15 minutes'
      where run_id=$1 and business_id=$2 and lease_owner=$3`, [job.run_id, job.business_id, this.owner]);
    if (result.rowCount !== 1) throw Object.assign(new Error('Job lease lost'), { code: 'REFRESH_LEASE_LOST' });
  }

  async spending(runId) {
    const row = (await this.db.query(`select
      coalesce(sum(credits) filter(where run_id=$1),0)::int as cycle,
      coalesce(sum(credits) filter(where created_at > now()-interval '31 days'),0)::int as rolling
      from review_refresh.requests`, [runId])).rows[0];
    return row;
  }

  async reserve(job, getUsage) {
    return this.transaction(async () => {
      // Serialize every reservation, including workers on different connections.
      const quota = (await this.db.query(`select *,account_checked_at > now()-interval '60 seconds' as fresh
        from review_refresh.schedule for update`)).rows[0];
      if (!quota.fresh || quota.account_remaining === null) {
        const usage = await getUsage();
        const outstanding = (await this.db.query(`select coalesce(sum(credits),0)::int as credits
          from review_refresh.requests where http_status is null and created_at>now()-interval '31 days'`)).rows[0].credits;
        quota.account_remaining = Math.max(0, usage.remaining - outstanding);
        await this.db.query('update review_refresh.schedule set account_remaining=$1,account_checked_at=now()', [quota.account_remaining]);
      }
      const spent = await this.spending(job.run_id);
      const run = (await this.db.query('select credit_limit from review_refresh.runs where id=$1', [job.run_id])).rows[0];
      assertBudget({ cycleSpent: spent.cycle, rollingSpent: spent.rolling,
        remaining: Number(quota.account_remaining), cycleLimit: run.credit_limit });
      const receipt = (await this.db.query(`insert into review_refresh.requests(run_id,business_id)
        values ($1,$2) returning id`, [job.run_id, job.business_id])).rows[0];
      await this.db.query('update review_refresh.schedule set account_remaining=account_remaining-$1', [LIMITS.requestCredits]);
      return receipt.id;
    });
  }

  async recordResponse(id, status, cost, remaining) {
    await this.transaction(async () => {
      await this.db.query(`update review_refresh.schedule set account_remaining=
        least(account_remaining-($1::bigint-$2::bigint),
          coalesce($3::bigint,account_remaining-($1::bigint-$2::bigint)))`, [cost, LIMITS.requestCredits, remaining]);
      await this.db.query('update review_refresh.requests set http_status=$2,credits=$3,remaining_credits=$4 where id=$1',
        [id, status, cost, remaining]);
    });
  }

  async savePending(job, page) {
    const result = await this.db.query(`update review_refresh.jobs set pending_page=$3
      where run_id=$1 and business_id=$2 and lease_owner=$4`,
    [job.run_id, job.business_id, JSON.stringify(page), this.owner]);
    if (result.rowCount !== 1) throw Object.assign(new Error('Job lease lost'), { code: 'REFRESH_LEASE_LOST' });
  }

  async lockJob(job) {
    const result = await this.db.query(`select business_id from review_refresh.jobs
      where run_id=$1 and business_id=$2 and lease_owner=$3 for update`, [job.run_id, job.business_id, this.owner]);
    if (result.rowCount !== 1) throw Object.assign(new Error('Job lease lost'), { code: 'REFRESH_LEASE_LOST' });
  }

  async savePage(job, page, reviews, imageFailures) {
    return this.transaction(async () => {
      await this.lockJob(job);
      const keys = [job.run_id, job.business_id];
      let inserted = 0;
      if (reviews.length) {
        const values = reviews.map(review => ({
          google_review_id: review.review_id, author_name: review.user?.name ?? 'Anonymous',
          author_photo_url: review.user?.thumbnail ?? null, rating: review.rating,
          text: review.snippet ?? '', relative_time: review.date ?? '', images: review.images,
        }));
        const stored = await this.db.query(`insert into public.reviews
          (business_id,google_review_id,author_name,author_photo_url,rating,text,relative_time,images)
          select $1, r.* from jsonb_to_recordset($2::jsonb) as r(google_review_id text,
            author_name text,author_photo_url text,rating integer,text text,relative_time text,images jsonb)
          on conflict(google_review_id) do update set author_name=excluded.author_name,
            author_photo_url=excluded.author_photo_url,rating=excluded.rating,text=excluded.text,
            relative_time=excluded.relative_time,images=excluded.images
          where reviews.business_id=excluded.business_id`,
        [job.business_id, JSON.stringify(values)]);
        if (stored.rowCount !== reviews.length) throw new Error('Review ID belongs to another business');
        inserted = (await this.db.query(`insert into review_refresh.seen_reviews(run_id,business_id,review_id)
          select $1,$2,unnest($3::text[]) on conflict do nothing`, [...keys, reviews.map(review => review.review_id)])).rowCount;
      }
      const target = refreshTarget(page.place_info?.reviews ?? job.target);
      const metadata = { ...job.metadata, ...page.place_info,
        data_id: page.search_parameters?.data_id ?? job.metadata.data_id ?? job.scrapedo_data_id };
      const visited = [...job.visited_cursors, job.cursor ?? ''];
      const stagnant = inserted === 0 ? job.stagnant_pages + 1 : 0;
      await this.db.query(`update review_refresh.jobs set pending_page=null,cursor=$3,
        target=$4,metadata=$5,pages=pages+1,visited_cursors=$6,stagnant_pages=$7,
        failures=0,image_failures=image_failures+$8,updated_at=clock_timestamp()
        where run_id=$1 and business_id=$2`,
      [...keys, page.pagination?.next_page_token || null, target, JSON.stringify(metadata),
        JSON.stringify(visited), stagnant, imageFailures]);
      const count = (await this.db.query(`select count(*)::int as count from review_refresh.seen_reviews
        where run_id=$1 and business_id=$2`, keys)).rows[0].count;
      const decision = pageDecision({ count, target, nextCursor: page.pagination?.next_page_token,
        visited, stagnantPages: stagnant, sortPass: job.sort_pass });
      if (decision.action === 'complete' || decision.action === 'partial') {
        await this.db.query(`update review_refresh.jobs set terminal_status=$3,error=$4
          where run_id=$1 and business_id=$2`, [...keys, decision.action, decision.reason]);
      }
      return { count, target, metadata, visited, stagnant, pages: job.pages + 1 };
    });
  }

  async fail(job) {
    // No upstream response bodies, URLs, tokens, or personal review content enter logs.
    await this.db.query(`update review_refresh.jobs set failures=failures+1,
      status=case when failures>=2 then 'failed' else status end,
      completed_at=case when failures>=2 then now() else completed_at end,
      error='Page processing failed; inspect provider/account and rerun after correction',
      updated_at=clock_timestamp() where run_id=$1 and business_id=$2`, [job.run_id, job.business_id]);
  }

  async heartbeat(runId, pause = null) {
    await this.db.query('update review_refresh.runs set heartbeat_at=now(),pause_reason=coalesce($2,pause_reason) where id=$1', [runId, pause]);
  }

  async finish(runId) {
    await this.db.query(`update review_refresh.runs set finished_at=now(), heartbeat_at=now(),
      pause_reason=null,status=case when exists(select 1 from review_refresh.jobs where run_id=$1
      and (status <> 'complete' or image_failures > 0)) then 'completed_with_errors' else 'completed' end
      where id=$1 and not exists(select 1 from review_refresh.jobs where run_id=$1 and status='pending')`, [runId]);
  }

  async summary(runId) {
    // CLI receipts may be public GitHub logs: omit admin identity and dispatch nonce.
    const run = (await this.db.query(`select id,started_at,finished_at,heartbeat_at,status,pause_reason,credit_limit,source,worker_started_at
      from review_refresh.runs where id=$1`, [runId])).rows[0];
    const jobs = (await this.db.query(`select j.business_id,j.business_name as name,j.status,j.target,j.pages,j.error,j.image_failures,
      (select count(*)::int from review_refresh.seen_reviews s where s.run_id=j.run_id and s.business_id=j.business_id) as fetched
      from review_refresh.jobs j where j.run_id=$1 order by j.business_name`, [runId])).rows;
    return { run, spending: await this.spending(runId), jobs };
  }
}

export function safeFailure(error) {
  return error instanceof BudgetPause ? error.message : 'Refresh worker failed; no credentials or provider response were logged';
}
