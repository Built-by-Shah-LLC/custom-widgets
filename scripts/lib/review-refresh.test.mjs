import { describe, expect, it, vi } from 'vitest';
import { assertBudget, assertTarget, BudgetPause, chargedCredits, pageDecision, parsePage, parseUsage, refreshTarget } from './review-refresh-policy.mjs';
import { runWorker, requestPage, mirrorPage, readUsage, publicationCandidates } from './review-refresh-worker.mjs';
import { RefreshStore } from './review-refresh-store.mjs';
import * as imageStorage from '../../src/lib/review-image-storage.ts';

const page = { reviews: [{ review_id: 'r1', rating: 5, snippet: 'review' }], place_info: { reviews: 1 } };
const job = { run_id: 'run', business_id: 'business', place_id: 'place', metadata: {}, sort_pass: 0, failures: 0 };

function fakeStore(jobs = [{ ...job }]) {
  return {
    db: { query: vi.fn().mockResolvedValue({ rowCount: 0 }) },
    acquire: vi.fn().mockResolvedValue(true),
    getRun: vi.fn().mockResolvedValue({ id: 'run', credit_limit: 50000 }),
    nextJob: vi.fn().mockImplementation(async () => jobs.shift()),
    spending: vi.fn().mockResolvedValue({ cycle: 0, rolling: 0 }),
    reserve: vi.fn().mockImplementation(async (_job, getUsage) => { await getUsage(); return 1; }),
    recordResponse: vi.fn().mockResolvedValue(undefined),
    savePending: vi.fn().mockResolvedValue(undefined),
    savePage: vi.fn().mockResolvedValue({ pages: 1, count: 1, target: 1 }),
    heartbeat: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
    finish: vi.fn().mockResolvedValue(undefined),
    summary: vi.fn().mockResolvedValue({ run: { id: 'run' } }),
  };
}

function network(cost = '10') {
  return vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
    IsActive: true, RemainingMonthlyRequest: 249650, MaxMonthlyRequest: 250000,
  }))).mockResolvedValueOnce(new Response(JSON.stringify(page), {
    headers: { 'Scrape.do-Request-Cost': cost, 'Scrape.do-Remaining-Credits': '249640' },
  }));
}

const settings = { token: 'secret', mirror: vi.fn().mockResolvedValue({ reviews: page.reviews, failures: 0 }), log: vi.fn() };

describe('credit protection', () => {
  it.each([
    { cycleSpent: 49991, rollingSpent: 0, remaining: 250000 },
    { cycleSpent: 0, rollingSpent: 199991, remaining: 250000 },
    { cycleSpent: 0, rollingSpent: 0, remaining: 50009 },
    { cycleSpent: NaN, rollingSpent: 0, remaining: 250000 },
  ])('refuses a request at an unsafe budget boundary', input => {
    expect(() => assertBudget(input)).toThrow(BudgetPause);
  });
  it('permits the final reserved request but no more', () => {
    expect(() => assertBudget({ cycleSpent: 49990, rollingSpent: 199990, remaining: 50010 })).not.toThrow();
  });
  it('keeps the conservative reservation when a response has no cost header', () => {
    expect(chargedCredits(new Headers())).toBe(10);
    expect(chargedCredits(new Headers({ 'scrape.do-request-cost': '0' }))).toBe(0);
    expect(() => chargedCredits(new Headers({ 'scrape.do-request-cost': 'garbage' }))).toThrow();
  });
  it('fails closed on malformed usage', () => {
    expect(() => parseUsage({ IsActive: true, RemainingMonthlyRequest: '250000' })).toThrow();
  });
});

describe('latest 500 reviews and provider limitations', () => {
  it('continues beyond 40 but stops at 500 even for a 55,480-review business', () => {
    for (const count of [40, 100, 480]) {
      expect(pageDecision({ count, target: 55480, nextCursor: 'next', visited: [], stagnantPages: 0, sortPass: 0 }).action).toBe('continue');
    }
    expect(refreshTarget(55480)).toBe(500);
    expect(refreshTarget(97)).toBe(97);
    expect(pageDecision({ count: 500, target: 55480, nextCursor: 'more', visited: [], stagnantPages: 0 }).action).toBe('complete');
  });
  it('does not report a missing cursor as a complete full-history sync', () => {
    const input = { count: 5, target: 500, nextCursor: null, visited: [], stagnantPages: 0 };
    expect(pageDecision({ ...input, sortPass: 0 }).action).toBe('partial');
    expect(pageDecision({ ...input, sortPass: 1 }).action).toBe('partial');
  });
  it('bounds duplicate tokens and endlessly changing duplicate pages', () => {
    expect(pageDecision({ count: 20, target: 80, nextCursor: 'old', visited: ['old'], stagnantPages: 0, sortPass: 1 }).reason).toBe('repeated_page_token');
    expect(pageDecision({ count: 20, target: 80, nextCursor: 'new', visited: [], stagnantPages: 2, sortPass: 1 }).action).toBe('partial');
  });
  it('does not call unknown totals complete', () => {
    expect(pageDecision({ count: 20, target: null, nextCursor: null, visited: [], stagnantPages: 0, sortPass: 1 }).action).toBe('partial');
  });
  it('accepts zero totals and rejects invalid provider objects', () => {
    expect(parsePage({ reviews: [], place_info: { reviews: 0 } })).toBeTruthy();
    expect(() => parsePage({ error: 'provider error' })).toThrow();
    expect(() => parsePage({ reviews: [{ rating: 5 }] })).toThrow();
  });
  it('passes the durable cursor and correct live API sort', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}'));
    await requestPage({ ...job, cursor: 'checkpoint', sort_pass: 1, metadata: { data_id: 'data' } }, 'secret', fetchImpl);
    const url = fetchImpl.mock.calls[0][0];
    expect(url.searchParams.get('next_page_token')).toBe('checkpoint');
    expect(url.searchParams.get('sort_by')).toBe('newest');
    expect(url.searchParams.get('data_id')).toBe('data');
    expect(url.searchParams.has('place_id')).toBe(false);
  });
});

describe('resumption and paid-request ordering', () => {
  it('does nothing when another worker holds the lock or the cycle is not due', async () => {
    const store = fakeStore();
    store.acquire.mockResolvedValueOnce(false);
    const fetchImpl = network();
    await runWorker(store, { ...settings, fetchImpl });
    expect(store.getRun).not.toHaveBeenCalled();
    store.getRun.mockResolvedValueOnce(null);
    await runWorker(store, { ...settings, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('reserves credits before scraping and saves the response before image work', async () => {
    const store = fakeStore();
    const fetchImpl = network();
    const mirror = vi.fn().mockResolvedValue({ reviews: page.reviews, failures: 0 });
    await runWorker(store, { ...settings, fetchImpl, mirror });
    expect(store.reserve.mock.invocationCallOrder[0]).toBeLessThan(fetchImpl.mock.invocationCallOrder[1]);
    expect(store.savePending.mock.invocationCallOrder[0]).toBeLessThan(mirror.mock.invocationCallOrder[0]);
    expect(store.recordResponse).toHaveBeenCalledWith(1, 200, 10, 249640);
    expect(store.finish).toHaveBeenCalledWith('run');
  });
  it('resumes a paid page without fetching or charging it again', async () => {
    const store = fakeStore([{ ...job, pending_page: page }]);
    const fetchImpl = network();
    await runWorker(store, { ...settings, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.reserve).not.toHaveBeenCalled();
    expect(store.savePage).toHaveBeenCalled();
  });
  it('resumes publication after a crash without fetching again', async () => {
    const store = fakeStore([{ ...job, terminal_status: 'complete' }]);
    const publish = vi.fn().mockResolvedValue({ status: 'complete' });
    const fetchImpl = network();
    await runWorker(store, { ...settings, fetchImpl, publish });
    expect(publish).toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('stops before scraping when the cycle budget is exhausted', async () => {
    const store = fakeStore();
    store.reserve.mockRejectedValueOnce(new BudgetPause('Cycle credit limit reached'));
    const fetchImpl = network();
    await runWorker(store, { ...settings, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.heartbeat).toHaveBeenCalledWith('run', 'Cycle credit limit reached');
  });
  it('records an unexpected actual charge and pauses without losing the paid page', async () => {
    const store = fakeStore();
    await runWorker(store, { ...settings, fetchImpl: network('25') });
    expect(store.recordResponse).toHaveBeenCalledWith(1, 200, 25, 249640);
    expect(store.savePending).toHaveBeenCalled();
    expect(store.savePage).not.toHaveBeenCalled();
  });
  it('stops on database faults instead of spending more credits', async () => {
    const store = fakeStore();
    store.savePending.mockRejectedValueOnce(Object.assign(new Error('db failure'), { code: '08006' }));
    await expect(runWorker(store, { ...settings, fetchImpl: network() })).rejects.toThrow('db failure');
    expect(store.fail).not.toHaveBeenCalled();
  });
  it('rolls back the complete publication transaction on failure', async () => {
    const client = { query: vi.fn().mockResolvedValue({}) };
    const store = new RefreshStore(client);
    await expect(store.transaction(async () => { throw new Error('cache failure'); })).rejects.toThrow('cache failure');
    expect(client.query.mock.calls.map(call => call[0])).toEqual(['BEGIN', 'ROLLBACK']);
  });
});

describe('Supabase media and exact review cap', () => {
  it('publishes only this cycle on completion, ignoring stale relative dates from earlier cycles', () => {
    const rows = [
      { google_review_id: 'stale', relative_time: 'a day ago' },
      { google_review_id: 'latest', relative_time: 'a month ago' },
      { google_review_id: 'excluded', relative_time: 'an hour ago', is_excluded: true },
    ];
    const seen = new Set(['latest', 'excluded']);
    expect(publicationCandidates(rows, seen, true).map(row => row.google_review_id)).toEqual(['latest']);
    expect(publicationCandidates(rows, seen, false).map(row => row.google_review_id)).toEqual(['latest', 'stale']);
  });
  it('keeps at most 500 unique IDs and stores the avatar alongside review photos', async () => {
    const storage = 'https://project.supabase.co/storage/v1/object/public/review-images/';
    vi.stubEnv('SUPABASE_URL', 'https://project.supabase.co');
    const mirror = vi.spyOn(imageStorage, 'mirrorRefreshedReviewImages').mockImplementation(async (_id, inputs) => ({
      reviews: inputs.map(input => ({ reviewId: input.reviewId, images: [`${storage}${input.reviewId}.jpg`] })),
      failedImages: 0,
    }));
    try {
      const store = { db: { query: vi.fn()
        .mockResolvedValueOnce({ rows: Array.from({ length: 499 }, (_, i) => ({ review_id: `old-${i}` })) })
        .mockResolvedValueOnce({ rows: [{ google_review_id: 'new-0', images: ['https://lh3.googleusercontent.com/old'],
          author_photo_url: 'https://lh3.googleusercontent.com/old-avatar' }] }) } };
      const result = await mirrorPage(store, job, { reviews: Array.from({ length: 20 }, (_, i) => ({
        review_id: `new-${i}`, rating: 5, images: ['https://lh3.googleusercontent.com/photo'],
        user: { thumbnail: 'https://lh3.googleusercontent.com/avatar' },
      })) });
      expect(result.reviews).toHaveLength(1);
      expect(result.reviews[0].user.thumbnail).toBe(`${storage}new-0:avatar.jpg`);
      expect(result.reviews[0].images).toEqual([`${storage}new-0.jpg`]);
      expect(mirror.mock.calls[0][1]).toHaveLength(2);
      expect(mirror.mock.calls[0][1].every(input => input.previousImages.length === 0)).toBe(true);
    } finally {
      mirror.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

describe('free usage endpoint resilience', () => {
  it('retries transient HTTP failures without issuing paid requests', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ IsActive: true,
        RemainingMonthlyRequest: 249110, MaxMonthlyRequest: 250000 })));
    const wait = vi.fn();
    expect(await readUsage('secret', fetchImpl, wait)).toEqual({ remaining: 249110, allowance: 250000 });
    expect(wait.mock.calls).toEqual([[2000], [30000]]);
    expect(fetchImpl.mock.calls.every(([url]) => url.pathname === '/info')).toBe(true);
  });
  it('pauses after bounded network retries and immediately on bad credentials', async () => {
    const wait = vi.fn();
    const networkFailure = vi.fn().mockRejectedValue(new Error('sensitive URL'));
    await expect(readUsage('secret', networkFailure, wait)).rejects.toThrow('network failure');
    expect(networkFailure).toHaveBeenCalledTimes(3);
    const unauthorized = vi.fn().mockResolvedValue(new Response('', { status: 401 }));
    await expect(readUsage('secret', unauthorized, wait)).rejects.toThrow('HTTP 401');
    expect(unauthorized).toHaveBeenCalledTimes(1);
    await expect(readUsage('secret', vi.fn().mockResolvedValue(new Response('invalid json')), wait))
      .rejects.toThrow('invalid response');
  });
});

describe('production target guard', () => {
  const ref = 'abcdefghijklmnopqrst';
  const env = { REVIEW_REFRESH_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`,
    DATABASE_URL: `postgres://postgres.${ref}:password@aws-0.pooler.supabase.com:5432/postgres`,
    SCRAPEDO_TOKEN: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test' };
  it('requires an explicit matching project and a session connection', () => {
    expect(() => assertTarget(env)).not.toThrow();
    expect(() => assertTarget({ ...env, REVIEW_REFRESH_PROJECT_REF: '' })).toThrow();
    expect(() => assertTarget({ ...env, DATABASE_URL: env.DATABASE_URL.replace(':5432', ':6543') })).toThrow();
    expect(() => assertTarget({ ...env, SUPABASE_URL: 'https://different.supabase.co' })).toThrow();
  });
});
