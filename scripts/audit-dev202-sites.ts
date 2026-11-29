import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local', quiet: true });
async function main() {
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const { data, error } = await db.from('allowed_domains').select('domain');
if (error) throw error;
const domains = (data ?? []).map((row) => row.domain as string).filter((domain) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain));
const results: Array<{ domain: string; status: number | string; ids: string[] }> = [];
for (let i = 0; i < domains.length; i += 10) {
  results.push(...await Promise.all(domains.slice(i, i + 10).map(async (domain) => {
    try {
      const response = await fetch(`https://${domain}/main`, { signal: AbortSignal.timeout(15000) });
      const html = await response.text();
      return { domain, status: response.status, ids: [...new Set([...html.matchAll(/data-bbs-embed=["']([0-9a-f-]{36})["']/gi)].map((m) => m[1]))] };
    } catch (cause) { return { domain, status: cause instanceof Error ? cause.name : 'error', ids: [] }; }
  })));
}
const refs = results.flatMap((r) => r.ids.map((id) => ({ domain: r.domain, id })));
const failed: Array<{ domain: string; id: string; status: number | string }> = [];
for (let i = 0; i < refs.length; i += 10) {
  await Promise.all(refs.slice(i, i + 10).map(async ({ domain, id }) => {
    try {
      const response = await fetch(`https://builtbyshahwidgets.com/api/embeds/widget/${id}/data.js`, {
        headers: { Referer: `https://${domain}/main` }, signal: AbortSignal.timeout(30000),
      });
      const body = await response.text();
      if (response.status !== 200 || !body.startsWith('window.__BBS_WIDGET_DATA_BY_ORIGIN__=')) failed.push({ domain, id, status: response.status });
    } catch (cause) { failed.push({ domain, id, status: cause instanceof Error ? cause.name : 'error' }); }
  }));
}
console.log(JSON.stringify({ domains: domains.length, reachableMain: results.filter((r) => r.status === 200).length,
  pagesWithEmbeds: results.filter((r) => r.ids.length > 0).length, refs: refs.length, failed,
  noEmbedOrUnreachable: results.filter((r) => r.status !== 200 || r.ids.length === 0) }));
}
void main();
