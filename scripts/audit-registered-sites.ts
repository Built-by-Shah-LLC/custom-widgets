import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local', quiet: true });
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Supabase read credentials are required');
const db = createClient(url, key);
async function main() {
  const { data, error } = await db.from('allowed_domains').select('domain');
  if (error) throw new Error(error.message);
  const domains = (data ?? []).map((row) => row.domain)
    .filter((domain) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain));
  const results: Array<{ domain: string; status: number | string; hasEmbed: boolean; widgets: number }> = [];
  const embedRefs: Array<{ domain: string; id: string }> = [];
  for (let index = 0; index < domains.length; index += 10) {
    const batch = domains.slice(index, index + 10);
    results.push(...await Promise.all(batch.map(async (domain) => {
      try {
        const response = await fetch(`https://${domain}/main`, { signal: AbortSignal.timeout(15000) });
        const html = await response.text();
        const ids = new Set([...html.matchAll(/data-bbs-embed=["']([0-9a-f-]{36})["']/gi)].map((match) => match[1]));
        for (const id of ids) embedRefs.push({ domain, id });
        return { domain, status: response.status, hasEmbed: html.includes('builtbyshahwidgets.com'), widgets: ids.size };
      } catch (error) {
        return { domain, status: error instanceof Error ? error.name : 'error', hasEmbed: false, widgets: 0 };
      }
    })));
  }
  const reachable = results.filter((r) => r.status === 200);
  const embedded = reachable.filter((r) => r.hasEmbed);
  const failedBootstraps: Array<{ domain: string; id: string; status: number | string }> = [];
  for (let index = 0; index < embedRefs.length; index += 10) {
    await Promise.all(embedRefs.slice(index, index + 10).map(async ({ domain, id }) => {
      try {
        const response = await fetch(`https://builtbyshahwidgets.com/api/embeds/widget/${id}/data.js`,
          { headers: { Referer: `https://${domain}/main` }, signal: AbortSignal.timeout(30000) });
        const body = await response.text();
        if (response.status !== 200 || !body.startsWith('window.__BBS_WIDGET_DATA_BY_ORIGIN__=')) {
          failedBootstraps.push({ domain, id, status: response.status });
        }
      } catch (error) {
        failedBootstraps.push({ domain, id, status: error instanceof Error ? error.name : 'error' });
      }
    }));
  }
  console.log(JSON.stringify({ total: domains.length, reachableMain: reachable.length,
    reachableWithEmbed: embedded.length,
    embedReferences: embedRefs.length, failedBootstraps,
    issues: results.filter((r) => r.status !== 200 || !r.hasEmbed).slice(0, 25) }));
}
void main();
