import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { computeDisplayedReviews } from '../src/lib/widget-public-payload';

config({ path: '.env.local', quiet: true });
const apply = process.argv.includes('--apply');
if (apply && process.env.ALLOW_DISPLAYED_REVIEWS_BACKFILL !== 'true') {
  throw new Error('Set ALLOW_DISPLAYED_REVIEWS_BACKFILL=true to apply to the selected database');
}
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
const db = createClient(url, key);
async function main() {
  let count = 0;
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from('widgets')
      .select('id, cached_reviews, displayed_reviews, min_rating, excluded_review_ids, image_filtering, sort_by, max_reviews')
      .is('displayed_reviews', null).order('id').range(offset, offset + 99);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (let index = 0; index < data.length; index += 10) {
      const batch = data.slice(index, index + 10);
      await Promise.all(batch.map(async (row) => {
        if (apply) {
          const result = await db.from('widgets')
            .update({ displayed_reviews: computeDisplayedReviews(row) })
            .eq('id', row.id).is('displayed_reviews', null);
          if (result.error) throw new Error(result.error.message);
        }
      }));
      count += batch.length;
    }
    if (apply) console.log(`Updated ${count} widgets so far`);
    if (data.length < 100) break;
    if (apply) offset = -100;
  }
  console.log(`${apply ? 'Updated' : 'Would update'} ${count} widgets`);
}
void main();
