import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

test('review widgets request Supabase media and never legacy Google images', async ({ page }) => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const origin = 'https://widget-fixture.example';
  const storage = 'https://project.supabase.co/storage/v1/object/public/review-images/';
  const bundle = fs.readFileSync(path.resolve('public/widget.js'), 'utf8');
  const requests: string[] = [];
  const payload = { schemaVersion: 1, kind: 'reviews',
    config: { id, widget_type: 'google_reviews_carousel', max_reviews: 10, min_rating: 1,
      carousel_autoplay: false, image_filtering: 'all', sort_by: 'newest' },
    business: { name: 'Media fixture', address: '', totalReviews: 2, averageRating: 5 },
    reviews: [
      { id: 'stored', authorName: 'Stored Author', authorPhotoUrl: `${storage}avatar.png`,
        images: [`${storage}photo.png`], text: 'Stored review media', rating: 5, relativeTime: '1 day ago' },
      { id: 'legacy', authorName: 'Legacy Author', authorPhotoUrl: 'https://lh3.googleusercontent.com/avatar',
        images: ['https://lh3.googleusercontent.com/photo'], text: 'Legacy review media', rating: 5, relativeTime: '2 days ago' },
    ] };
  page.on('request', request => requests.push(request.url()));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixture') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><div data-bbs-embed="${id}"></div>
        <script>window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(origin)}:{${JSON.stringify(id)}:${JSON.stringify(payload)}}};</script>
        <script src="${origin}/widget.js"></script>` });
    }
    if (url.pathname === '/widget.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.href.startsWith(storage)) return route.fulfill({ contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUxkAAAAASUVORK5CYII=', 'base64') });
    return route.abort('blockedbyclient');
  });
  await page.goto(`${origin}/fixture`);
  await expect(page.locator('[data-bbs-mounted="true"]')).toHaveCount(1);
  await expect(page.getByText('Stored review media')).toBeVisible();
  await expect.poll(() => requests.filter(url => url.startsWith(storage)).length).toBeGreaterThan(0);
  expect(requests.filter(url => /googleusercontent|\/api\/v1\/review-images\?/.test(url))).toEqual([]);
  const imageSources = await page.locator('[data-bbs-mounted="true"] img').evaluateAll(images =>
    images.map(image => (image as HTMLImageElement).src));
  expect(imageSources.filter(url => /googleusercontent/.test(url))).toEqual([]);
});
