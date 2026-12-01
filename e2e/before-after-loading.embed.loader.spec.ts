import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ORIGIN = 'https://widget-fixture.example';
const NEAR = '11111111-1111-4111-8111-111111111111';
const FAR = '22222222-2222-4222-8222-222222222222';
const AUTO = '33333333-3333-4333-8333-333333333333';
const bundle = readFileSync(resolve('public/widget.js'), 'utf8');
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/RZkAAAAASUVORK5CYII=', 'base64');

for (const width of [1280, 390]) {
  test(`defers distant Before/After images and preserves interaction at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const requests: string[] = [];
    page.on('request', request => {
      if (request.url().startsWith('https://images.example/')) requests.push(request.url());
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/fixture') {
        await route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0">
          <div data-bbs-embed="${NEAR}"></div>
          <div style="height:5000px"></div>
          <div data-bbs-embed="${FAR}"></div>
          <script src="${ORIGIN}/widget.js"></script>
        </body></html>` });
      } else if (url.pathname === '/widget.js') {
        await route.fulfill({ contentType: 'application/javascript', body: bundle });
      } else if (url.pathname.endsWith('/data.js')) {
        const id = url.pathname.split('/')[4];
        const value = { schemaVersion: 1, kind: 'before-after', config: {
          id, before_image_url: `https://images.example/${id}/before.png`,
          after_image_url: `https://images.example/${id}/after.png`, aspect_ratio: '4:3',
        } };
        await route.fulfill({ contentType: 'application/javascript', body:
          `window.__BBS_WIDGET_DATA_BY_ORIGIN__=window.__BBS_WIDGET_DATA_BY_ORIGIN__||{};` +
          `window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}]=window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}]||{};` +
          `window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}][${JSON.stringify(id)}]=${JSON.stringify(value)};` +
          `window.dispatchEvent(new CustomEvent('bbs:widget-data-ready',{detail:{id:${JSON.stringify(id)},origin:${JSON.stringify(ORIGIN)}}}));` });
      } else if (url.hostname === 'images.example') {
        await route.fulfill({ contentType: 'image/png', body: image });
      } else if (url.pathname === '/api/v1/widget-timing') {
        await route.fulfill({ status: 204 });
      } else await route.abort('blockedbyclient');
    });
    await page.goto(`${ORIGIN}/fixture`);
    const near = page.locator(`[data-bbs-embed="${NEAR}"]`).locator('[data-bbs-slider]');
    const far = page.locator(`[data-bbs-embed="${FAR}"]`).locator('[data-bbs-slider]');
    await expect(near).toBeVisible();
    await expect(far).toHaveCount(1);
    await expect.poll(() => requests.filter(url => url.includes(NEAR)).length).toBe(2);
    await expect.poll(() => near.locator('img').evaluateAll(images =>
      images.length === 2 && images.every(image => (image as HTMLImageElement).naturalWidth > 0)
    )).toBe(true);
    const beforeBox = await far.boundingBox();
    expect(beforeBox?.height).toBeGreaterThan(100);
    await page.waitForTimeout(600);
    expect(requests.filter(url => url.includes(FAR))).toHaveLength(0);
    await far.scrollIntoViewIfNeeded();
    await expect.poll(() => requests.filter(url => url.includes(FAR)).length).toBe(2);
    await expect.poll(() => far.locator('img').evaluateAll(images =>
      images.length === 2 && images.every(image => (image as HTMLImageElement).naturalWidth > 0)
    )).toBe(true);
    const afterBox = await far.boundingBox();
    expect(Math.abs(afterBox!.height - beforeBox!.height)).toBeLessThan(1);
    await far.focus();
    await page.keyboard.press('ArrowRight');
    await expect(far).toHaveAttribute('aria-valuenow', '71');
    const box = await far.boundingBox();
    await page.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.8, box!.y + box!.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(far).toHaveAttribute('aria-valuenow', '80');
  });
}

for (const width of [1280, 390]) {
test(`keeps auto aspect height and starts auto-slide on visibility at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('https://images.example/')) requests.push(request.url());
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auto-fixture') {
      await route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0">
        <div style="height:3000px"></div><div data-bbs-embed="${AUTO}"></div>
        <script src="${ORIGIN}/widget.js"></script></body></html>` });
    } else if (url.pathname === '/widget.js') {
      await route.fulfill({ contentType: 'application/javascript', body: bundle });
    } else if (url.pathname.endsWith('/data.js')) {
      const value = { schemaVersion: 1, kind: 'before-after', config: {
        id: AUTO, before_image_url: `https://images.example/${AUTO}/before.png`,
        after_image_url: `https://images.example/${AUTO}/after.png`,
        aspect_ratio: 'auto', auto_slide: true, animation_duration: 1,
      } };
      await route.fulfill({ contentType: 'application/javascript', body:
        `window.__BBS_WIDGET_DATA_BY_ORIGIN__=window.__BBS_WIDGET_DATA_BY_ORIGIN__||{};` +
        `window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}]=window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}]||{};` +
        `window.__BBS_WIDGET_DATA_BY_ORIGIN__[${JSON.stringify(ORIGIN)}][${JSON.stringify(AUTO)}]=${JSON.stringify(value)};` +
        `window.dispatchEvent(new CustomEvent('bbs:widget-data-ready',{detail:{id:${JSON.stringify(AUTO)},origin:${JSON.stringify(ORIGIN)}}}));` });
    } else if (url.hostname === 'images.example') {
      await route.fulfill({ contentType: 'image/png', body: image });
    } else if (url.pathname === '/api/v1/widget-timing') {
      await route.fulfill({ status: 204 });
    } else await route.abort('blockedbyclient');
  });
  await page.goto(`${ORIGIN}/auto-fixture`);
  const slider = page.locator(`[data-bbs-embed="${AUTO}"]`).locator('[data-bbs-slider]');
  await expect(slider).toHaveCount(1);
  await expect.poll(() => requests.filter(url => url.includes(AUTO)).length).toBe(2);
  const before = await slider.boundingBox();
  expect(before?.height).toBeGreaterThan(100);
  await slider.scrollIntoViewIfNeeded();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBe(25);
  const after = await slider.boundingBox();
  expect(Math.abs(after!.height - before!.height)).toBeLessThan(1);
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
});
}
