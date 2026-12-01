import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { configFromDbRow } from '../src/lib/widget-config';
import { mapReviewsToClient } from '../src/lib/widget-mappers';
import { selectDisplayedReviews } from '../src/lib/review-sort';
import type { BootstrapReviewsData } from '../src/lib/bootstrap';

async function main() {
  const url = process.argv[2] || 'https://online.autoworxcollisioncenter.com/main';
  const prefix = process.argv[3] || 'test-results/client-carousel';
  const localBundle = process.argv[4] ? fs.readFileSync(process.argv[4], 'utf8') : null;
  fs.mkdirSync(path.dirname(prefix), { recursive: true });
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      if (localBundle) await page.route(/https:\/\/builtbyshahwidgets\.com\/(?:api\/embeds\/)?widget(?:\.[a-f0-9]{16})?\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: localBundle }));
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      // Let host-page reveal scripts initialize before jumping down the page.
      // Third-party tracking can delay load; it is not a widget requirement.
      await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => {});
      await page.waitForFunction(() => document.querySelector('[data-bbs-embed]')?.getAttribute('data-bbs-mounted') === 'true');
      const carousels = page.locator('[data-bbs-widget="carousel"]');
      await expect(carousels.first()).toBeAttached();
      const checked = [];
      for (let i = 0; i < await carousels.count(); i++) {
        const carousel = carousels.nth(i);
        if (!await carousel.evaluate(el => el.getBoundingClientRect().width > 0)) continue;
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
        const perPage = width < 768 ? 1 : config.carouselReviewsPerSlide;
        const pageCount = Math.ceil(expected.length / perPage);
        const seen = [];
        const active = carousel.locator('[data-carousel-page][aria-hidden="false"]');
        // Auto-playing widgets are checked against whichever page is currently active.
        // The fixture suite separately verifies the four-second timer.
        for (let p = 0; p < Math.max(1, pageCount); p++) {
          // Read the page index and cards atomically: live autoplay may advance
          // between two separate browser calls.
          const { current, cards } = await active.evaluate(el => ({
            current: Number(el.getAttribute('data-carousel-page')),
            cards: [...el.querySelectorAll('[data-carousel-review]')].map(card => ({ id: card.getAttribute('data-carousel-review'), text: card.querySelector('.cw-carousel-text')?.textContent || '', content: card.textContent || '' })),
          }));
          const wanted = expected.slice(current * perPage, (current + 1) * perPage);
          expect(cards.map(card => card.id)).toEqual(wanted.map(review => review.id));
          expect(cards.map(card => card.text)).toEqual(wanted.map(review => review.text || ''));
          cards.forEach((card, index) => expect(card.content).toContain(wanted[index].authorName));
          seen.push(...cards.map(card => card.id));
          expect(await carousel.locator('[data-carousel-review]').count()).toBeLessThanOrEqual(perPage * 3);
          if (pageCount > 1) {
            await carousel.getByRole('button', { name: 'Next reviews', exact: true }).click();
            if (config.carouselAutoplay) await expect(active).not.toHaveAttribute('data-carousel-page', String(current));
            else await expect(active).toHaveAttribute('data-carousel-page', String((current + 1) % pageCount));
          }
        }
        if (!config.carouselAutoplay) expect(new Set(seen).size).toBe(expected.length);
        await page.waitForTimeout(500);
        await carousel.screenshot({ path: `${prefix}-${width}-${i}.png` });
        checked.push({ id: snapshot.id, reviews: expected.length, pages: pageCount, mountedCards: await carousel.locator('[data-carousel-review]').count() });
      }
      expect(checked.length).toBeGreaterThan(0);
      const unmounted = await page.locator('[data-bbs-embed]:not([data-bbs-mounted="true"])').count();
      expect(unmounted).toBe(0);
      results.push({ url, width, checked, unmounted });
      console.log(JSON.stringify(results.at(-1)));
      await page.close();
    }
  } finally { await browser.close(); }
  fs.writeFileSync(`${prefix}.json`, JSON.stringify(results, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
