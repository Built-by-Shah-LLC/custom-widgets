export const LIMITS = Object.freeze({
  cycleCredits: 50_000,
  rollingCredits: 200_000,
  reserveCredits: 50_000,
  requestCredits: 10,
  intervalDays: 10,
  maxReviews: 500,
});

export class BudgetPause extends Error {}

export function assertBudget({ cycleSpent, rollingSpent, remaining, cycleLimit = LIMITS.cycleCredits }) {
  if (![cycleSpent, rollingSpent, remaining, cycleLimit].every(Number.isFinite)) {
    throw new BudgetPause('Credit accounting unavailable');
  }
  if (cycleSpent + LIMITS.requestCredits > cycleLimit) throw new BudgetPause('Cycle credit limit reached');
  // A rolling 31-day ceiling also covers every ordinary monthly billing window.
  if (rollingSpent + LIMITS.requestCredits > LIMITS.rollingCredits) throw new BudgetPause('31-day credit limit reached');
  if (remaining - LIMITS.requestCredits < LIMITS.reserveCredits) throw new BudgetPause('Account credit reserve reached');
}

export function parseUsage(value) {
  if (value?.IsActive !== true || !Number.isSafeInteger(value.RemainingMonthlyRequest)
    || !Number.isSafeInteger(value.MaxMonthlyRequest) || value.RemainingMonthlyRequest < 0) {
    throw new BudgetPause('Scrape.do usage response is unavailable or inactive');
  }
  return { remaining: value.RemainingMonthlyRequest, allowance: value.MaxMonthlyRequest };
}

export function parsePage(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.reviews)) {
    throw new Error('Scrape.do returned no valid reviews array');
  }
  for (const review of value.reviews) {
    if (!review || typeof review.review_id !== 'string' || !review.review_id
      || !Number.isInteger(review.rating) || review.rating < 1 || review.rating > 5) {
      throw new Error('Scrape.do returned a review without a stable ID or valid rating');
    }
  }
  const total = value.place_info?.reviews;
  if (total !== undefined && (!Number.isSafeInteger(total) || total < 0)) {
    throw new Error('Scrape.do returned an invalid review total');
  }
  const cursor = value.pagination?.next_page_token;
  if (cursor !== undefined && cursor !== null && typeof cursor !== 'string') {
    throw new Error('Scrape.do returned an invalid pagination cursor');
  }
  return value;
}

export function refreshTarget(total) {
  return Number.isSafeInteger(total) && total >= 0 ? Math.min(total, LIMITS.maxReviews) : LIMITS.maxReviews;
}

export function pageDecision({ count, target, nextCursor, visited, stagnantPages }) {
  if (count >= refreshTarget(target)) return { action: 'complete', reason: 'target_reached' };
  const reason = !nextCursor ? 'missing_next_page_token'
    : visited.includes(nextCursor) ? 'repeated_page_token'
      : stagnantPages >= 2 ? 'no_new_reviews' : null;
  if (!reason) return { action: 'continue', reason: null };
  // A relevance fallback can include older reviews. Never mix it into a newest-only refresh.
  return { action: 'partial', reason };
}

export function chargedCredits(headers) {
  const raw = headers.get('scrape.do-request-cost');
  if (raw === null) return LIMITS.requestCredits; // conservative reservation, never assume failures are free
  const cost = Number(raw);
  if (!Number.isSafeInteger(cost) || cost < 0) throw new BudgetPause('Invalid Scrape.do request cost');
  return cost;
}

export function assertTarget(env) {
  const expected = env.REVIEW_REFRESH_PROJECT_REF;
  if (!expected || !/^[a-z0-9]{20}$/.test(expected)) throw new Error('Explicit REVIEW_REFRESH_PROJECT_REF required');
  const url = new URL(env.SUPABASE_URL);
  const db = new URL(env.DATABASE_URL);
  if (url.protocol !== 'https:' || url.hostname !== `${expected}.supabase.co`) {
    throw new Error('Supabase project does not match the approved refresh target');
  }
  const direct = db.hostname === `db.${expected}.supabase.co`;
  const pooler = db.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(db.username) === `postgres.${expected}`;
  if ((!direct && !pooler) || (db.port && db.port !== '5432')) {
    throw new Error('Use the matching direct or session-pooler database connection (port 5432)');
  }
  if (!env.SCRAPEDO_TOKEN || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Worker secrets are missing');
}
