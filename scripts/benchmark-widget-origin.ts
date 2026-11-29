import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

config({ path: '.env.local', quiet: true });
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Supabase read credentials are required');
const db = createClient(url, key);
const output = process.argv[process.argv.indexOf('--output') + 1];
if (!process.argv.includes('--output') || !output) throw new Error('Pass --output FILE');

async function main() {
  const { data, error } = await db.from('widgets').select('id, cached_reviews').order('id').limit(100);
  if (error) throw new Error(error.message);
  const rows = (data ?? []).sort((a, b) => JSON.stringify(b.cached_reviews).length - JSON.stringify(a.cached_reviews).length).slice(0, 10);
  const measurements = [];
  for (const row of rows) {
    const started = performance.now();
    const response = await fetch(`https://builtbyshahwidgets.com/api/embeds/widget/${row.id}/data.js`,
      { signal: AbortSignal.timeout(30000) });
    const body = await response.text();
    measurements.push({ id: row.id, status: response.status,
      elapsedMs: Math.round(performance.now() - started),
      bytes: Buffer.byteLength(body),
      sha256: createHash('sha256').update(body).digest('hex'),
      cache: response.headers.get('x-vercel-cache') });
    if (response.status !== 200 || !body.startsWith('window.__BBS_WIDGET_DATA_BY_ORIGIN__=')) {
      throw new Error(`Widget ${row.id} did not return a bootstrap script`);
    }
  }
  const times = measurements.map((m) => m.elapsedMs).sort((a, b) => a - b);
  const result = { measuredAt: new Date().toISOString(), sample: measurements.length,
    medianMs: times[Math.floor(times.length / 2)], maxMs: times.at(-1), measurements };
  writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ sample: result.sample, medianMs: result.medianMs, maxMs: result.maxMs,
    totalBytes: measurements.reduce((sum, m) => sum + m.bytes, 0),
    cacheStatuses: [...new Set(measurements.map((m) => m.cache))] }));
}
void main();
