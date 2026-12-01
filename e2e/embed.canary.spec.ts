import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Use the deployed fixture's source IDs, not obsolete local-database seed IDs.
const fixture = fs.readFileSync('embed-site/index.html', 'utf8');
const ids = [...fixture.matchAll(/data-bbs-embed="([a-f0-9-]+)"/g)].map(match => match[1]);

for (const width of [1280, 390]) {
  test(`live read-only canary at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // Exercise candidate HTML/bundle against real public payloads before release.
    // Normal canary runs use the actual deployed page and script without routes.
    if (process.env.E2E_CANARY_LOCAL_PREVIEW === 'true') {
      await page.route('https://embed-site-seven.vercel.app/', route => route.fulfill({ contentType: 'text/html', body: fixture }));
      await page.route('https://builtbyshahwidgets.com/api/embeds/widget.js', route => route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync('public/widget.js', 'utf8') }));
    }
    await page.goto('/');
    for (const id of ids) {
      const host = page.locator(`[data-bbs-embed="${id}"]`);
      await expect(host).toHaveAttribute('data-bbs-mounted', 'true');
      await expect(host.locator('[data-bbs-widget]')).toHaveCount(1);
    }
    await expect(page.locator('link[rel="preconnect"]')).toHaveAttribute('href', 'https://builtbyshahwidgets.com');
    expect(await page.locator('link[rel="preconnect"]').getAttribute('crossorigin')).toBeNull();
    expect(await page.locator('script[src$="/data.js"]:not([async])').count()).toBeGreaterThan(0);
    const carousel = page.locator('[data-bbs-widget="carousel"]');
    await carousel.scrollIntoViewIfNeeded();
    const active = carousel.locator('[data-carousel-page][aria-hidden="false"]');
    await expect(active).toHaveAttribute('data-carousel-page', '0');
    await carousel.getByRole('button', { name: 'Next reviews', exact: true }).click();
    await expect(active).toHaveAttribute('data-carousel-page', '1');
    for (const slider of await page.locator('[data-bbs-slider]').all()) {
      await slider.scrollIntoViewIfNeeded();
      await expect.poll(() => slider.locator('img').evaluateAll(imgs => imgs.length === 2 && imgs.every(img => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0))).toBe(true);
    }
  });
}
