// Synthetic /e2e/harness: no database access, real production embed bundle.
// Usage: node scripts/measure-carousel.mjs <bundle path> <output prefix>
import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';

const bundle = await fs.readFile(process.argv[2] || 'public/widget.js', 'utf8');
const prefix = process.argv[3] || 'test-results/carousel';
await fs.mkdir(path.dirname(prefix), { recursive: true });
const origin = 'https://widget-fixture.example';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const value = {
  schemaVersion: 1, kind: 'reviews',
  config: { id, widget_type: 'google_reviews_carousel', max_reviews: 40, sort_by: 'most_relevant', carousel_reviews_per_slide: 5 },
  business: { name: 'Carousel Benchmark', address: '', averageRating: 4.8, totalReviews: 40 },
  reviews: Array.from({ length: 40 }, (_, i) => ({
    id: `review-${i}`, authorName: `Reviewer ${i + 1}`, rating: 5,
    text: `Review ${i + 1}: ` + 'Helpful service and excellent repairs. '.repeat(1 + i % 6),
    relativeTime: 'a week ago', images: [],
  })),
};
const browser = await chromium.launch();
const results = [];
try {
  for (const width of [1280, 390]) {
    const runs = [];
    for (let run = 0; run < 9; run++) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.on('pageerror', error => console.error(error.message));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      if (run === 0) await cdp.send('Tracing.start', { categories: 'devtools.timeline,blink.user_timing,loading', transferMode: 'ReturnAsStream' });
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/e2e/harness') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><title>Carousel benchmark</title></head><body style="margin:16px;font-family:Arial"><div data-bbs-embed="${id}"></div><script>window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(origin)}:{${JSON.stringify(id)}:${JSON.stringify(value)}}};</script><script src="${origin}/widget.js"></script></body></html>` });
        if (url.pathname === '/widget.js') return route.fulfill({ contentType: 'application/javascript', body: `performance.mark('carousel-start');${bundle};requestAnimationFrame(function painted(){if(!document.querySelector('[data-bbs-embed]').shadowRoot?.querySelector('[data-bbs-widget="carousel"]'))return requestAnimationFrame(painted);requestAnimationFrame(()=>performance.measure('carousel-paint','carousel-start'));});` });
        return route.fulfill({ status: 204 });
      });
      await page.goto(`${origin}/e2e/harness`);
      await page.waitForFunction(() => performance.getEntriesByName('carousel-paint').length);
      await page.waitForTimeout(250);
      const metrics = await cdp.send('Performance.getMetrics');
      runs.push(await page.evaluate(metrics => {
        const root = document.querySelector('[data-bbs-embed]').shadowRoot;
        return { nodes: root.querySelectorAll('*').length, svgs: root.querySelectorAll('svg').length,
          paintMs: performance.getEntriesByName('carousel-paint')[0].duration,
          scriptMs: metrics.find(m => m.name === 'ScriptDuration').value * 1000,
          layoutMs: metrics.find(m => m.name === 'LayoutDuration').value * 1000 };
      }, metrics.metrics));
      if (run === 0) {
        await page.screenshot({ path: `${prefix}-${width}.png`, fullPage: true });
        const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
        await cdp.send('Tracing.end');
        const { stream } = await done;
        let trace = '';
        for (;;) { const chunk = await cdp.send('IO.read', { handle: stream }); trace += chunk.data; if (chunk.eof) break; }
        await cdp.send('IO.close', { handle: stream });
        await fs.writeFile(`${prefix}-${width}-trace.json`, trace);
      }
      await page.close();
    }
    const median = key => [...runs].map(r => r[key]).sort((a,b) => a-b)[4];
    results.push({ width, runs, median: Object.fromEntries(Object.keys(runs[0]).map(key => [key, median(key)])) });
  }
} finally { await browser.close(); }
await fs.writeFile(`${prefix}.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map(({ width, median }) => ({ width, ...median })), null, 2));
