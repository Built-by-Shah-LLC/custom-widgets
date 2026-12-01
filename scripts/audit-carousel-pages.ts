// Read-only rendering/data audit of registered /main pages. Run from a directory
// with .env.local; optional third argument substitutes a candidate widget bundle.
import { config as loadEnv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { configFromDbRow } from '../src/lib/widget-config';
import { mapReviewsToClient } from '../src/lib/widget-mappers';
import { selectDisplayedReviews } from '../src/lib/review-sort';
import type { BootstrapReviewsData } from '../src/lib/bootstrap';

async function main() {
  loadEnv({ path: '.env.local', quiet: true });
  const output = process.argv[2] || 'reports/dev-200-browser-audit.json';
  const bundle = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8') : null;
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await db.from('allowed_domains').select('domain');
  if (error) throw error;
  const retryDomains = process.env.AUDIT_DOMAINS?.split(',');
  const domains = data.map(row => row.domain as string).filter(domain => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain) && (!retryDomains || retryDomains.includes(domain)));
  const browser = await chromium.launch();
  const results: Record<string, unknown>[] = [];
  let next = 0;
  async function worker() {
    while (next < domains.length) {
      const domain = domains[next++];
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      try {
        if (bundle) await page.route(/https:\/\/builtbyshahwidgets\.com\/(?:api\/embeds\/)?widget(?:\.[a-f0-9]{16})?\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: bundle }));
        const response = await page.goto(`https://${domain}/main`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        const hosts = page.locator('[data-bbs-embed]');
        const count = await hosts.count();
        if (response?.status() !== 200 || count === 0) {
          results.push({ domain, status: response?.status(), hosts: count, excluded: true });
          continue;
        }
        await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => {});
        await page.waitForFunction(() => [...document.querySelectorAll('[data-bbs-embed]')].every(el => el.getAttribute('data-bbs-mounted') === 'true' && el.shadowRoot?.querySelector('[data-bbs-widget]')), undefined, { timeout: 30000 });
        const carousels = page.locator('[data-bbs-widget="carousel"]');
        const checked = [];
        for (let i = 0; i < await carousels.count(); i++) {
          const carousel = carousels.nth(i);
          if (!await carousel.evaluate(el => el.getBoundingClientRect().width > 0)) continue;
          // GHL reveal animations can miss a jump straight past their trigger.
          // Scroll through the section as a visitor does before testing controls.
          const top = await carousel.evaluate(el => el.getBoundingClientRect().top + scrollY);
          for (let y = 0; y < top; y += 500) {
            await page.evaluate(y => scrollTo(0, y), y);
            await page.waitForTimeout(100);
          }
          await carousel.evaluate(el => el.scrollIntoView({ block: 'center' }));
          await expect(carousel).toBeVisible({ timeout: 20_000 });
          const snapshot = await carousel.evaluate(el => {
            const host = (el.getRootNode() as ShadowRoot).host as HTMLElement;
            const id = host.dataset.bbsEmbed!;
            const store = (window as unknown as { __BBS_WIDGET_DATA_BY_ORIGIN__: Record<string, Record<string, BootstrapReviewsData>> }).__BBS_WIDGET_DATA_BY_ORIGIN__;
            return { id, data: store['https://builtbyshahwidgets.com'][id] };
          });
          const config = configFromDbRow(snapshot.data.config);
          const expected = selectDisplayedReviews(mapReviewsToClient(snapshot.data.reviews), config);
          const perPage = config.carouselReviewsPerSlide;
          const pageCount = Math.ceil(expected.length / perPage);
          if (!pageCount) await expect(carousel).toContainText('No reviews to display.');
          else for (let p = 0; p < Math.min(2, pageCount); p++) {
            const active = carousel.locator('[data-carousel-page][aria-hidden="false"]');
            const { index, cards } = await active.evaluate(el => ({
              index: Number(el.getAttribute('data-carousel-page')),
              cards: [...el.querySelectorAll('[data-carousel-review]')].map(card => ({ id: card.getAttribute('data-carousel-review'), text: card.querySelector('.cw-carousel-text')?.textContent || '' })),
            }));
            const wanted = expected.slice(index * perPage, (index + 1) * perPage);
            expect(cards).toEqual(wanted.map(review => ({ id: review.id, text: review.text || '' })));
            expect(await carousel.locator('[data-carousel-review]').count()).toBeLessThanOrEqual(perPage * 3);
            if (pageCount > 1) {
              await carousel.getByRole('button', { name: 'Next reviews', exact: true }).click();
              if (config.carouselAutoplay) await expect(active).not.toHaveAttribute('data-carousel-page', String(index));
              else await expect(active).toHaveAttribute('data-carousel-page', String((index + 1) % pageCount));
            }
          }
          checked.push({ id: snapshot.id, displayedReviews: expected.length, pages: pageCount });
        }
        results.push({ domain, hosts: count, carousels: checked, passed: true });
      } catch (error) { results.push({ domain, error: String(error) }); }
      finally {
        await page.close();
        console.log(JSON.stringify({ completed: results.length, total: domains.length, last: results.at(-1) }));
      }
    }
  }
  try { await Promise.all(retryDomains ? [worker()] : [worker(), worker(), worker()]); }
  finally { await browser.close(); }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ total: results.length, passed: results.filter(r => r.passed).length, excluded: results.filter(r => r.excluded).length, failures: results.filter(r => r.error) }));
  if (results.some(r => r.error)) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
