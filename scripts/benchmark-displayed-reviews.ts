import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { computeDisplayedReviews } from '../src/lib/widget-public-payload';

config({ path: '.env.local', quiet: true });
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
const db = createClient(url, key);

async function main() {
  const after = process.argv.includes('--after');
  const { data, error } = await db.from('widgets')
    .select('id, cached_reviews, min_rating, excluded_review_ids, image_filtering, sort_by, max_reviews')
    .order('id').limit(100);
  if (error) throw new Error(error.message);
  const rows = (data ?? []).sort((a, b) =>
    JSON.stringify(b.cached_reviews).length - JSON.stringify(a.cached_reviews).length).slice(0, 10);
  if (!rows.length) throw new Error('No widgets to benchmark');
  let cachedBytes = 0;
  let displayedBytes = 0;
  for (const row of rows) {
    const displayed = computeDisplayedReviews(row);
    cachedBytes += Buffer.byteLength(JSON.stringify(row.cached_reviews));
    displayedBytes += Buffer.byteLength(JSON.stringify(displayed));
  }
  const durations: number[] = [];
  let parity = true;
  for (const row of rows) {
    const start = performance.now();
    const { data: fetched, error: readError } = await db.from('widgets')
      .select(after ? 'displayed_reviews' : 'cached_reviews, min_rating, excluded_review_ids, image_filtering, sort_by, max_reviews')
      .eq('id', row.id).single();
    durations.push(performance.now() - start);
    if (readError) throw new Error(readError.message);
    if (after) parity &&= isDeepStrictEqual((fetched as unknown as { displayed_reviews: unknown }).displayed_reviews, computeDisplayedReviews(row));
  }
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({ mode: after ? 'after' : 'before', sample: rows.length,
    cachedBytes, displayedBytes, reductionPercent: Math.round(100 * (1 - displayedBytes / cachedBytes)),
    readMedianMs: durations[Math.floor(durations.length / 2)], readMaxMs: durations.at(-1),
    ...(after ? { parity } : {}) }));
}
void main();
