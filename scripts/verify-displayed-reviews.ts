import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { isDeepStrictEqual } from 'node:util';
import { computeDisplayedReviews } from '../src/lib/widget-public-payload';

config({ path: '.env.local', quiet: true });
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Supabase read credentials are required');
const db = createClient(url, key);
async function main() {
  let checked = 0;
  const mismatches: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from('widgets')
      .select('id, cached_reviews, displayed_reviews, min_rating, excluded_review_ids, image_filtering, sort_by, max_reviews')
      .order('id').range(offset, offset + 99);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (const row of data) {
      checked++;
      if (!isDeepStrictEqual(row.displayed_reviews, computeDisplayedReviews(row))) mismatches.push(row.id);
    }
    if (data.length < 100) break;
  }
  console.log(JSON.stringify({ checked, mismatchCount: mismatches.length, mismatches }));
  if (mismatches.length) process.exitCode = 1;
}
void main();
