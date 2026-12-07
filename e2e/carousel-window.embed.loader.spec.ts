import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

const origin = 'https://widget-fixture.example';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bundle = fs.readFileSync('public/widget.js', 'utf8');

async function mount(page: Page, count = 40, autoplay = false) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const value = { schemaVersion: 1, kind: 'reviews',
    config: { id, widget_type: 'google_reviews_carousel', max_reviews: 40, sort_by: 'most_relevant', carousel_reviews_per_slide: 5, carousel_autoplay: autoplay },
    business: { name: 'Carousel Shop', address: '', totalReviews: count, averageRating: 4.8 },
    reviews: Array.from({ length: count }, (_, i) => ({ id: `r${i}`, authorName: `Author ${i + 1}`, rating: 5,
      text: `Review ${i + 1}: ` + 'Excellent repairs. '.repeat(i > 10 ? 30 : 1), relativeTime: 'a week ago',
      images: [`https://project.supabase.co/storage/v1/object/public/review-images/${i}.svg`] })),
  };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/widget.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.hostname === 'project.supabase.co') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>' });
    return route.fulfill({ status: 204 });
  });
  await page.setContent(`<div data-bbs-embed="${id}"></div><script>window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(origin)}:{${JSON.stringify(id)}:${JSON.stringify(value)}}};</script><script src="${origin}/widget.js"></script>`);
  const carousel = page.locator('[data-bbs-widget="carousel"]');
  await expect(carousel).toBeVisible();
  return { carousel, active: carousel.locator('[data-carousel-page][aria-hidden="false"]'), errors };
}

for (const width of [1280, 390]) {
  test(`bounded DOM, all reviews, wraparound, height and lightbox at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { carousel, active, errors } = await mount(page);
    const perPage = width < 768 ? 1 : 5;
    const pages = 40 / perPage;
    const seen: string[] = [];
    let previousHeight = 0;
    for (let i = 0; i < pages; i++) {
      await expect(active).toHaveAttribute('data-carousel-page', String(i));
      await expect(active.locator('.cw-carousel-text')).toHaveCount(perPage);
      seen.push(...await active.locator('.cw-carousel-text').allTextContents());
      expect(await carousel.locator('.cw-carousel-text').count()).toBeLessThanOrEqual(perPage * 3);
      await page.waitForTimeout(400); // allow height and transform transitions to finish
      const height = await active.locator('..').locator('..').evaluate(el => el.getBoundingClientRect().height);
      expect(height).toBeGreaterThanOrEqual(previousHeight - 1);
      previousHeight = height;
      const box = await active.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
      await carousel.getByRole('button', { name: 'Next reviews', exact: true }).click();
    }
    expect(seen.map(text => text.match(/^Review (\d+):/)![1])).toEqual(Array.from({ length: 40 }, (_, i) => String(i + 1)));
    await expect(active).toHaveAttribute('data-carousel-page', '0');
    await carousel.getByRole('button', { name: 'Previous reviews', exact: true }).click();
    await expect(active).toHaveAttribute('data-carousel-page', String(pages - 1));
    await active.getByRole('button', { name: 'Open review photo', exact: true }).first().click();
    await expect(page.getByRole('dialog', { name: 'Review photo' })).toBeVisible();
    await page.getByRole('button', { name: 'Close photo viewer' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Adjacent offscreen photos must not be keyboard/screen-reader controls.
    expect(await carousel.locator('[data-carousel-page][aria-hidden="true"]:not([inert])').count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('distant dot jumps, breakpoints and last-page clamping', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { carousel, active } = await mount(page);
  await carousel.getByRole('button', { name: 'Go to slide 7', exact: true }).click();
  await expect(active).toHaveAttribute('data-carousel-page', '6');
  await expect(active.locator('..')).toHaveCSS('transition-property', 'none');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(active.locator('.cw-carousel-text')).toHaveCount(1);
  await expect(carousel.locator('[aria-live="polite"]')).toHaveText('7 / 40');
  // Wrap back to page 39 from zero, then shrink page count by resizing.
  for (let i = 0; i < 7; i++) await carousel.getByRole('button', { name: 'Previous reviews', exact: true }).click();
  await expect(active).toHaveAttribute('data-carousel-page', '39');
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(active).toHaveAttribute('data-carousel-page', '19');
  await expect(active.locator('.cw-carousel-text')).toHaveCount(2);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(active).toHaveAttribute('data-carousel-page', '7');
  await expect(active.locator('.cw-carousel-text')).toHaveCount(5);
  await carousel.getByRole('button', { name: 'Next reviews', exact: true }).click();
  await expect(active).toHaveAttribute('data-carousel-page', '0');
});

test('mobile starts with one card without a desktop-width correction render', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.evaluate(() => {
    const original = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      const root = original.call(this, options);
      const observer = new MutationObserver(() => {
        const firstPage = root.querySelector('[data-carousel-page]');
        if (!firstPage) return;
        (window as unknown as { firstCarouselCards: number }).firstCarouselCards = firstPage.children.length;
        observer.disconnect();
      });
      observer.observe(root, { childList: true, subtree: true });
      return root;
    };
  });
  await mount(page);
  expect(await page.evaluate(() => (window as unknown as { firstCarouselCards: number }).firstCarouselCards)).toBe(1);
});

test('autoplay advances and wraps with bounded pages', async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 900 });
  const { active } = await mount(page, 4, true);
  await page.clock.runFor(500); // mount effects register the timer
  for (const expected of [1, 2, 3, 0]) {
    await page.clock.runFor(4000);
    await expect(active).toHaveAttribute('data-carousel-page', String(expected));
  }
});

test('empty and single-review widgets have no pagination controls', async ({ page }) => {
  const empty = await mount(page, 0);
  await expect(empty.carousel).toContainText('No reviews to display.');
  await expect(empty.carousel.getByRole('button')).toHaveCount(0);
  await page.reload();
  const single = await mount(page, 1);
  await expect(single.active.locator('.cw-carousel-text')).toHaveCount(1);
  await expect(single.carousel.getByRole('button', { name: 'Next reviews' })).toHaveCount(0);
});
