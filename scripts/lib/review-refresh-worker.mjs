import { chargedCredits, LIMITS, BudgetPause, parsePage, parseUsage } from './review-refresh-policy.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { mirrorRefreshedReviewImages } from '../../src/lib/review-image-storage.ts';
import { uploadVerifiedReviewImage } from '../../src/lib/verified-review-image-upload.ts';
import { mapReviewRow } from '../../src/lib/widget-mappers.ts';
import { computeDisplayedReviews } from '../../src/lib/widget-public-payload.ts';
import { isSupabaseReviewImageUrl } from '../../src/lib/review-images.ts';
import { relativeTimeToMs } from '../../src/lib/review-sort.ts';

export async function readUsage(token, fetchImpl = fetch, wait = delay) {
  const url = new URL('https://api.scrape.do/info');
  url.searchParams.set('token', token);
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
    } catch {
      if (attempt === 2) throw new BudgetPause('Could not verify Scrape.do credit balance (network failure)');
    }
    if (response?.ok) {
      let usage;
      try { usage = await response.json(); }
      catch { throw new BudgetPause('Could not verify Scrape.do credit balance (invalid response)'); }
      return parseUsage(usage);
    }
    await response?.body?.cancel();
    if ((response && response.status !== 429 && response.status < 500) || attempt === 2) {
      throw new BudgetPause(`Could not verify Scrape.do credit balance (HTTP ${response.status})`);
    }
    // Retry only this free usage endpoint; paid scraping remains checkpointed.
    await wait(response?.status === 429 ? 30_000 : 2000 * (attempt + 1));
  }
}

export async function requestPage(job, token, fetchImpl = fetch) {
  const url = new URL('https://api.scrape.do/plugin/google/maps/reviews');
  url.searchParams.set('token', token);
  const dataId = job.metadata.data_id || job.scrapedo_data_id;
  url.searchParams.set(dataId ? 'data_id' : 'place_id', dataId || job.place_id);
  url.searchParams.set('num', '20');
  url.searchParams.set('sort_by', 'newest');
  if (job.cursor) url.searchParams.set('next_page_token', job.cursor);
  return fetchImpl(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
}

export async function mirrorPage(store, job, page) {
  const seenRows = (await store.db.query(`select review_id from review_refresh.seen_reviews
    where run_id=$1 and business_id=$2`, [job.run_id, job.business_id])).rows;
  const seen = new Set(seenRows.map(row => row.review_id));
  let remaining = Math.max(0, LIMITS.maxReviews - seen.size);
  const unique = [...new Map(page.reviews.map(review => [review.review_id, review])).values()].filter(review => {
    if (seen.has(review.review_id)) return true;
    if (remaining === 0) return false;
    remaining--;
    return true;
  });
  const previous = (await store.db.query(`select google_review_id,images,author_photo_url from public.reviews
    where business_id=$1 and google_review_id=any($2::text[])`,
  [job.business_id, unique.map(review => review.review_id)])).rows;
  const previousById = new Map(previous.map(review => [review.google_review_id, review]));
  return mirrorMedia(job.business_id, unique, previousById);
}

function ownStoredImage(value) {
  return isSupabaseReviewImageUrl(value)
    && new URL(value).origin === new URL(process.env.SUPABASE_URL).origin;
}

async function mirrorMedia(businessId, unique, previousById) {
  const inputs = unique.flatMap(review => [{
    reviewId: review.review_id,
    images: review.images ?? [],
    previousImages: (previousById.get(review.review_id)?.images ?? []).filter(ownStoredImage),
  }, {
    reviewId: `${review.review_id}:avatar`,
    images: review.user?.thumbnail ? [review.user.thumbnail] : [],
    previousImages: [previousById.get(review.review_id)?.author_photo_url].filter(ownStoredImage),
  }]);
  const mirrored = await mirrorRefreshedReviewImages(businessId, inputs, {
    preserveMissingPreviousImages: true,
    reuseStoredImage: ownStoredImage,
    upload: input => uploadVerifiedReviewImage(input, {
      fetchImpl: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(20_000) }),
    }),
  });
  const images = new Map(mirrored.reviews.map(review => [review.reviewId, review.images]));
  return { reviews: unique.map(review => ({ ...review,
    user: { ...review.user, thumbnail: images.get(`${review.review_id}:avatar`)?.[0] ?? null },
    images: images.get(review.review_id) ?? [] })),
    failures: mirrored.failedImages };
}

export function publicationCandidates(rows, seen, complete) {
  return rows.filter(row => !row.is_excluded && (!complete || seen.has(row.google_review_id)))
    .sort((a, b) => Number(seen.has(b.google_review_id)) - Number(seen.has(a.google_review_id))
      || relativeTimeToMs(a.relative_time) - relativeTimeToMs(b.relative_time))
    .slice(0, LIMITS.maxReviews);
}

export async function publishJob(store, job) {
  const seen = new Set((await store.db.query(`select review_id from review_refresh.seen_reviews
    where run_id=$1 and business_id=$2`, [job.run_id, job.business_id])).rows.map(row => row.review_id));
  // Earlier manual refreshes kept Google avatars, and partial pages may leave
  // older candidates. Migrate that media before any of it enters a new snapshot.
  const candidates = publicationCandidates((await store.db.query(
    'select * from public.reviews where business_id=$1 and not is_excluded', [job.business_id])).rows,
  seen, job.terminal_status === 'complete');
  const needsStorage = candidates.filter(row => (row.author_photo_url && !ownStoredImage(row.author_photo_url))
    || (row.images ?? []).some(image => !ownStoredImage(image)));
  for (let offset = 0; offset < needsStorage.length; offset += 20) {
    await store.renew(job);
    const batch = needsStorage.slice(offset, offset + 20);
    const mirrored = await mirrorMedia(job.business_id, batch.map(row => ({
      review_id: row.google_review_id, images: row.images,
      user: { name: row.author_name, thumbnail: row.author_photo_url },
    })), new Map(batch.map(row => [row.google_review_id, row])));
    await store.transaction(async () => {
      await store.lockJob(job);
      await store.db.query(`update public.reviews r set images=m.images,author_photo_url=m.avatar
        from jsonb_to_recordset($2::jsonb) as m(review_id text,images jsonb,avatar text)
        where r.business_id=$1 and r.google_review_id=m.review_id`,
      [job.business_id, JSON.stringify(mirrored.reviews.map(review => ({
        review_id: review.review_id, images: review.images, avatar: review.user.thumbnail,
      })))]);
      await store.db.query(`update review_refresh.jobs set image_failures=image_failures+$3
        where run_id=$1 and business_id=$2`, [job.run_id, job.business_id, mirrored.failures]);
    });
    job.image_failures += mirrored.failures;
  }
  return store.transaction(async () => {
    await store.lockJob(job);
    // Direct SQL reads the full result without the Data API's default 1,000-row cap.
    await store.db.query('select id from public.businesses where id=$1 for update', [job.business_id]);
    const rows = (await store.db.query(`select * from public.reviews
      where business_id=$1 and not is_excluded order by relative_time desc,google_review_id`, [job.business_id])).rows;
    const cached = publicationCandidates(rows, seen, job.terminal_status === 'complete').map(mapReviewRow);
    const widgets = (await store.db.query(`select * from public.widgets where business_id=$1
      and widget_type in ('google_reviews','google_reviews_carousel') for update`, [job.business_id])).rows;
    for (const widget of widgets) {
      // Keep the latest 500 admin candidates; public payloads serve only displayed_reviews.
      const displayed = computeDisplayedReviews({ ...widget, cached_reviews: cached });
      await store.db.query(`update public.widgets set cached_reviews=$2,displayed_reviews=$3,last_synced_at=now()
        where id=$1`, [widget.id, JSON.stringify(cached), JSON.stringify(displayed)]);
    }
    const fetched = (await store.db.query(`select count(*)::int as count from review_refresh.seen_reviews
      where run_id=$1 and business_id=$2`, [job.run_id, job.business_id])).rows[0].count;
    await store.db.query(`update public.businesses set
      total_reviews=coalesce($2,total_reviews),average_rating=coalesce($3,average_rating),
      scrapedo_data_id=coalesce($4,scrapedo_data_id),review_sync_status=$5,
      review_sync_target=$6,review_sync_fetched=$7,review_sync_stop_reason=$8,
      review_sync_diagnostics=$9,updated_at=now(),
      reviews_last_attempted_at=now(),
      reviews_last_synced_at=case when $5='complete' then now() else reviews_last_synced_at end
      where id=$1`, [job.business_id, job.metadata.reviews ?? null, job.metadata.rating ?? null,
      job.metadata.data_id ?? null, job.terminal_status, job.target, fetched, job.error,
      JSON.stringify({ runId: job.run_id, fetchedPages: job.pages, imageFailures: job.image_failures, scheduled: true })]);
    await store.db.query(`update review_refresh.jobs set status=terminal_status,completed_at=now(),
      updated_at=now() where run_id=$1 and business_id=$2`, [job.run_id, job.business_id]);
    return { businessId: job.business_id, status: job.terminal_status, fetched, target: job.target,
      stored: cached.length, widgets: widgets.length, imageFailures: job.image_failures };
  });
}

export async function runWorker(store, { token, maxSeconds = 2400, maxRequests = Infinity,
  fetchImpl = fetch, mirror = mirrorPage, publish = publishJob, log = console.log, managedRun = null, stopSignal = null } = {}) {
  if (!managedRun && !await store.acquire()) return { skipped: 'Another refresh worker holds the database lock' };
  const run = managedRun ?? await store.getRun();
  if (!run) return { skipped: 'Next ten-day refresh is not due' };
  const deadline = Date.now() + maxSeconds * 1000;
  let requests = 0;
  await store.heartbeat(run.id);
  try {
    while (Date.now() < deadline && requests < maxRequests && !stopSignal?.aborted) {
      const job = await store.nextJob(run.id);
      if (!job) {
        await store.finish(run.id);
        break;
      }
      try {
        if (job.terminal_status) {
          log(JSON.stringify({ event: 'business_finished', ...await publish(store, job) }));
          continue;
        }
        let page = job.pending_page;
        if (!page) {
          const unexpected = (await store.db.query(`select 1 from review_refresh.requests
            where run_id=$1 and credits>$2 limit 1`, [run.id, LIMITS.requestCredits])).rowCount;
          if (unexpected) throw new BudgetPause('Provider request cost exceeded 10 credits; review pricing before continuing');
          const receiptId = await store.reserve(job, () => readUsage(token, fetchImpl));
          requests++;
          const response = await requestPage(job, token, fetchImpl);
          const cost = chargedCredits(response.headers);
          const headerBalance = response.headers.get('scrape.do-remaining-credits');
          const remaining = headerBalance === null ? null : Number(headerBalance);
          await store.recordResponse(receiptId, response.status, cost,
            Number.isSafeInteger(remaining) && remaining >= 0 ? remaining : null);
          if (!response.ok) {
            await response.body?.cancel();
            if ([401, 402, 403, 429].includes(response.status)) throw new BudgetPause(`Provider HTTP ${response.status}; worker paused`);
            throw new Error(`Provider HTTP ${response.status}`);
          }
          page = parsePage(await response.json());
          await store.savePending(job, page);
          if (cost > LIMITS.requestCredits) throw new BudgetPause('Provider request cost exceeded 10 credits; review pricing before continuing');
        }
        const mirrored = await mirror(store, job, page);
        const saved = await store.savePage(job, page, mirrored.reviews, mirrored.failures);
        log(JSON.stringify({ event: 'page_saved', businessId: job.business_id,
          pages: saved.pages, fetched: saved.count, target: saved.target, requestsThisInvocation: requests }));
        await store.heartbeat(run.id);
      } catch (error) {
        if (error instanceof BudgetPause) throw error;
        // DB connection/transaction failures must stop the process, never issue further paid requests.
        if (error?.code || store.db._ending) throw error;
        await store.fail(job);
        log(JSON.stringify({ event: 'business_page_failed', businessId: job.business_id, attempt: job.failures + 1 }));
      } finally {
        await store.release(job);
      }
    }
  } catch (error) {
    if (!(error instanceof BudgetPause)) throw error;
    await store.heartbeat(run.id, error.message);
    log(JSON.stringify({ event: 'budget_pause', reason: error.message }));
  }
  return store.summary(run.id);
}
