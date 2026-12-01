import { gzipSync, brotliCompressSync } from 'node:zlib';
import vm from 'node:vm';

const domain = process.argv[2] ?? 'online.garysautocollisioncenter.com';
const apiOrigin = process.argv[3] ?? 'https://builtbyshahwidgets.com';
const html = await (await fetch(`https://${domain}/main`)).text();
const ids = [...new Set([...html.matchAll(/data-bbs-embed=["']([0-9a-f-]{36})["']/gi)].map((match) => match[1]))];
const measurements = [];
for (const id of ids) {
  const response = await fetch(`${apiOrigin}/api/embeds/widget/${id}/data.js`, {
    headers: { Referer: `https://${domain}/main` },
  });
  if (response.status !== 200) throw new Error(`${id}: HTTP ${response.status}`);
  const body = await response.text();
  const sandbox = { window: { dispatchEvent() {} }, CustomEvent: class {} };
  vm.runInNewContext(body, sandbox);
  const payload = sandbox.window.__BBS_WIDGET_DATA__[id];
  if (payload?.kind !== 'reviews' || payload.config.widget_type !== 'google_reviews') continue;
  measurements.push({ id, reviews: payload.reviews.length, perPage: payload.config.drawer_reviews_per_page ?? 10,
    complete: payload.reviewsComplete !== false,
    rawBytes: Buffer.byteLength(body), gzipBytes: gzipSync(body).length,
    brotliBytes: brotliCompressSync(body).length });
}
console.log(JSON.stringify({ measuredAt: new Date().toISOString(), domain, apiOrigin, measurements }, null, 2));
