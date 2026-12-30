import { pageWidgetTiming } from '../src/lib/page-widget-timing';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const API_ORIGIN = 'https://widget-fixture.example';
const IDS = {
  static: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  dynamic: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  changed: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  badge: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
} as const;

const bundle = fs.readFileSync(
  path.resolve(process.cwd(), 'public/widget.js'),
  'utf8'
);
const preDev202Bundle = fs.readFileSync(
  path.resolve(process.cwd(), 'e2e/fixtures/widget-pre-dev202.txt'), 'utf8'
);

function payload(id: string, kind: 'before-after' | 'form' = 'before-after') {
  if (kind === 'form') {
    return {
      schemaVersion: 1,
      kind,
      config: {
        id,
        steps: [
          {
            id: 's1',
            heading: 'Contact',
            fields: [{ id: 'f1', type: 'text', label: 'Name', required: true }],
          },
        ],
      },
      schemaFingerprint: 'fixture-fingerprint',
    };
  }
  return {
    schemaVersion: 1,
    kind,
    config: {
      id,
      before_image_url: 'https://images.example/before.jpg',
      after_image_url: 'https://images.example/after.jpg',
    },
  };
}

function dataScript(id: string): string {
  const value = JSON.stringify(payload(id));
  const origin = JSON.stringify(API_ORIGIN);
  return `(${pageWidgetTiming.toString()})(${origin},${JSON.stringify(id)});(function(){var value=${value};window.__BBS_WIDGET_DATA_BY_ORIGIN__=window.__BBS_WIDGET_DATA_BY_ORIGIN__||{};window.__BBS_WIDGET_DATA_BY_ORIGIN__[${origin}]=window.__BBS_WIDGET_DATA_BY_ORIGIN__[${origin}]||{};window.__BBS_WIDGET_DATA_BY_ORIGIN__[${origin}][${JSON.stringify(id)}]=value;window.__BBS_WIDGET_DATA__=window.__BBS_WIDGET_DATA__||{};window.__BBS_WIDGET_DATA__[${JSON.stringify(id)}]=value;window.dispatchEvent(new CustomEvent("bbs:widget-data-ready",{detail:{id:${JSON.stringify(id)},origin:${origin}}}));})();`;
}

async function routeFixture(page: import('@playwright/test').Page) {
  const dataRequests = new Map<string, number>();
  const bundleRequests = { count: 0 };
  const allRequests: string[] = [];
  let notifyHoldRequested: () => void = () => {};
  let releaseHold: () => void = () => {};
  const holdRequested = new Promise<void>((resolve) => {
    notifyHoldRequested = resolve;
  });
  const holdRelease = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  page.on('request', (request) => allRequests.push(request.url()));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/widget.js') {
      bundleRequests.count += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: bundle,
      });
      return;
    }
    const dataMatch = url.pathname.match(/^\/api\/embeds\/widget\/([^/]+)\/data\.js$/);
    if (dataMatch) {
      const id = decodeURIComponent(dataMatch[1]);
      dataRequests.set(id, (dataRequests.get(id) ?? 0) + 1);
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: dataScript(id),
      });
      return;
    }
    if (url.pathname === '/hold.js') {
      notifyHoldRequested();
      await holdRelease;
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'window.__holdEnded=true;',
      });
      return;
    }
    if (url.pathname === '/loader.html') {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html><head><title>loader fixture</title></head><body>
          <div data-bbs-embed="${IDS.static}"></div>
          <script async src="${API_ORIGIN}/api/embeds/widget/${IDS.static}/data.js"></script>
          <script async src="${API_ORIGIN}/widget.js"></script>
          <script src="/hold.js"></script>
        </body></html>`,
      });
      return;
    }
    if (url.origin === API_ORIGIN || url.origin === 'https://images.example') {
      await route.abort('blockedbyclient');
      return;
    }
    await route.abort('blockedbyclient');
  });
  return { dataRequests, bundleRequests, allRequests, holdRequested, releaseHold };
}

async function waitForMounts(page: import('@playwright/test').Page, count: number) {
  await expect
    .poll(
      () =>
        page.locator('[data-bbs-embed][data-bbs-mounted="true"]')
          .count(),
      { timeout: 15_000 }
    )
    .toBe(count);
}

test.describe('isolated widget loader', () => {
  test('a pre-DEV-202 bundle displays a preview page and the full business count', async ({ page }) => {
    let reviewRequests = 0;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/widget.js') {
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: preDev202Bundle });
      } else if (url.pathname === `/api/embeds/widget/${IDS.badge}/data.js`) {
        const value = {
          schemaVersion: 1, kind: 'reviews', reviewsComplete: false,
          config: { id: IDS.badge, widget_type: 'google_reviews', drawer_reviews_per_page: 1 },
          business: { name: 'Badge Shop', address: '', totalReviews: 127, averageRating: 5 },
          reviews: [{ id: 'preview', authorName: 'Ada', rating: 5, text: 'Preview review', relativeTime: 'today', images: [] }],
        };
        await route.fulfill({ status: 200, contentType: 'application/javascript',
          body: `window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(API_ORIGIN)}:{${JSON.stringify(IDS.badge)}:${JSON.stringify(value)}}};` });
      } else if (url.pathname === `/api/v1/widgets/${IDS.badge}/reviews`) {
        reviewRequests += 1;
        await route.abort('blockedbyclient');
      } else if (url.pathname === '/api/v1/widget-timing') {
        await route.fulfill({ status: 204 });
      } else {
        await route.abort('blockedbyclient');
      }
    });
    await page.setContent(`<div data-bbs-embed="${IDS.badge}"></div><script async src="${API_ORIGIN}/api/embeds/widget/${IDS.badge}/data.js"></script><script async src="${API_ORIGIN}/widget.js"></script>`);
    await waitForMounts(page, 1);
    const host = page.locator(`[data-bbs-embed="${IDS.badge}"]`);
    await expect.poll(() => host.evaluate((node) => node.shadowRoot?.textContent?.includes('127 reviews'))).toBe(true);
    await host.locator('[data-bbs-widget="reviews"]').click();
    await expect.poll(() => host.evaluate((node) => node.shadowRoot?.textContent?.includes('Preview review'))).toBe(true);
    expect(reviewRequests).toBe(0);
  });

  test('keeps badge preview until interaction loads full reviews once', async ({ page }) => {
    let reviewRequests = 0;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/widget.js') {
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
      } else if (url.pathname === `/api/embeds/widget/${IDS.badge}/data.js`) {
        const value = {
          schemaVersion: 1, kind: 'reviews', reviewsComplete: false,
          config: { id: IDS.badge, widget_type: 'google_reviews' },
          business: { name: 'Badge Shop', address: '', totalReviews: 20, averageRating: 5 },
          reviews: [{ id: 'preview', authorName: 'Ada', rating: 5, text: 'Preview review', relativeTime: 'today', images: [] }],
        };
        await route.fulfill({ status: 200, contentType: 'application/javascript',
          body: `window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(API_ORIGIN)}:{${JSON.stringify(IDS.badge)}:${JSON.stringify(value)}}};` });
      } else if (url.pathname === `/api/v1/widgets/${IDS.badge}/reviews`) {
        reviewRequests += 1;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reviews: [
          { id: 'preview', authorName: 'Ada', rating: 5, text: 'Preview review', relativeTime: 'today', images: [] },
          { id: 'full', authorName: 'Grace', rating: 5, text: 'Full review', relativeTime: 'yesterday', images: [] },
        ] }) });
      } else if (url.pathname === '/api/v1/widget-timing') {
        await route.fulfill({ status: 204 });
      } else {
        await route.abort('blockedbyclient');
      }
    });
    await page.setContent(`<div data-bbs-embed="${IDS.badge}"></div><script async src="${API_ORIGIN}/api/embeds/widget/${IDS.badge}/data.js"></script><script async src="${API_ORIGIN}/widget.js"></script>`);
    await waitForMounts(page, 1);
    expect(reviewRequests).toBe(0);
    const badge = page.locator(`[data-bbs-embed="${IDS.badge}"]`).locator('[data-bbs-widget="reviews"]');
    await badge.hover();
    await expect.poll(() => reviewRequests).toBe(1);
    await badge.click();
    await expect.poll(() => page.locator(`[data-bbs-embed="${IDS.badge}"]`).evaluate((node) => node.shadowRoot?.textContent?.includes('Full review'))).toBe(true);
    await page.locator(`[data-bbs-embed="${IDS.badge}"]`).locator('button[aria-label="Close"]').click();
    await expect(page.locator(`[data-bbs-embed="${IDS.badge}"]`).locator('[role="dialog"]')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await badge.click();
    await expect(page.locator(`[data-bbs-embed="${IDS.badge}"]`).locator('[role="dialog"]')).toBeVisible();
    expect(reviewRequests).toBe(1);
  });

  test('renders and pages a carousel with the slim bundle', async ({ page }) => {
    const id = IDS.dynamic;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/widget.js') {
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
      } else if (url.pathname === `/api/embeds/widget/${id}/data.js`) {
        const value = { schemaVersion: 1, kind: 'reviews', config: { id, widget_type: 'google_reviews_carousel' },
          business: { name: 'Carousel Shop', address: '', totalReviews: 8, averageRating: 5 },
          reviews: [
            { id: 'one', authorName: 'Ada', rating: 5, text: 'First review', relativeTime: 'today', images: [] },
            { id: 'two', authorName: 'Grace', rating: 5, text: 'Second review', relativeTime: 'today', images: [] },
            ...Array.from({ length: 6 }, (_, index) => ({ id: `more-${index}`, authorName: 'Visitor', rating: 5, text: `Later review ${index}`, relativeTime: 'today', images: [] })),
          ] };
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.__BBS_WIDGET_DATA_BY_ORIGIN__={${JSON.stringify(API_ORIGIN)}:{${JSON.stringify(id)}:${JSON.stringify(value)}}};` });
      } else if (url.pathname === '/api/v1/widget-timing') await route.fulfill({ status: 204 });
      else await route.abort('blockedbyclient');
    });
    await page.setContent(`<div data-bbs-embed="${id}"></div><script async src="${API_ORIGIN}/api/embeds/widget/${id}/data.js"></script><script async src="${API_ORIGIN}/widget.js"></script>`);
    await waitForMounts(page, 1);
    const host = page.locator(`[data-bbs-embed="${id}"]`);
    await expect(host.locator('[data-bbs-widget="carousel"]')).toHaveCount(1);
    await expect(host.locator('[aria-label="Next reviews"]')).toBeVisible();
    await host.locator('[aria-label="Next reviews"]').click();
    await expect(host.locator('[aria-label="Go to slide 2"]')).toHaveCSS('opacity', '1');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(host.locator('[aria-label="Next reviews"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('mounts while a parser-blocking host script is held and does not fetch legacy JSON', async ({
    page,
  }) => {
    const fixture = await routeFixture(page);
    try {
      await page.goto(`https://widget-fixture.example/loader.html`, {
        waitUntil: 'commit',
      });
      await fixture.holdRequested;
      await waitForMounts(page, 1);
      await expect
        .poll(() =>
          page.locator(`[data-bbs-embed="${IDS.static}"]`).evaluate(
            (node) => node.shadowRoot?.textContent ?? ''
          )
        )
        .toContain('Before');
      const slider = page.locator(`[data-bbs-embed="${IDS.static}"]`).locator('[data-bbs-slider]');
      const divider = () => slider.evaluate((node) =>
        Array.from(node.children).find((child) => (child as HTMLElement).style.left.endsWith('%'))?.getAttribute('style') ?? ''
      );
      const before = await divider();
      const box = await slider.boundingBox();
      expect(box).toBeTruthy();
      await page.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height / 2);
      await page.mouse.down();
      await page.mouse.move(box!.x + box!.width * 0.8, box!.y + box!.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(divider).not.toBe(before);
      expect(await page.evaluate(() => document.readyState)).toBe('loading');
      expect(fixture.dataRequests.get(IDS.static)).toBe(1);
      expect(fixture.bundleRequests.count).toBe(1);
      // The load-timing beacon (POST /api/v1/widget-timing) is intentional
      // telemetry, not a legacy data fetch — exclude it from this assertion.
      const legacyDataRequests = fixture.allRequests.filter(
        (url) => url.includes('/api/v1/') && !url.includes('/api/v1/widget-timing')
      );
      expect(legacyDataRequests).toHaveLength(0);
    } finally {
      fixture.releaseHold();
    }
    await page.waitForLoadState('domcontentloaded');
  });

  test('dedupes same-ID dynamic bootstrap, tolerates repeated bundles, and mounts unknown IDs', async ({
    page,
  }) => {
    const fixture = await routeFixture(page);
    await page.setContent(`<!doctype html><html><body>
      <div data-bbs-embed="${IDS.dynamic}"></div>
      <div data-bbs-embed="${IDS.dynamic}"></div>
      <script async src="${API_ORIGIN}/widget.js"></script>
      <script async src="${API_ORIGIN}/widget.js?repeat=2"></script>
    </body></html>`);
    await waitForMounts(page, 2);
    expect(fixture.dataRequests.get(IDS.dynamic)).toBe(1);
    expect(fixture.bundleRequests.count).toBe(2);
    expect(
      await page.locator(`[data-bbs-embed="${IDS.dynamic}"]`).evaluateAll((nodes) =>
        nodes.map((node) => node.shadowRoot?.querySelectorAll('.custom-widget-root').length)
      )
    ).toEqual([1, 1]);
  });

  test('tears down owned nodes on ID changes/removal and leaves foreign roots untouched', async ({
    page,
  }) => {
    const fixture = await routeFixture(page);
    await page.setContent(`<!doctype html><html><body>
      <div id="owned" data-bbs-embed="${IDS.dynamic}"></div>
      <script async src="${API_ORIGIN}/widget.js"></script>
    </body></html>`);
    await waitForMounts(page, 1);
    await page.evaluate(({ id, replacement }) => {
      const host = document.querySelector<HTMLElement>('#owned')!;
      host.dataset.bbsEmbed = replacement;
      const foreign = document.createElement('div');
      foreign.dataset.bbsEmbed = id;
      foreign.attachShadow({ mode: 'open' }).textContent = 'foreign';
      document.body.append(foreign);
    }, { id: IDS.dynamic, replacement: IDS.changed });
    await expect
      .poll(() =>
        page.locator(`#owned[data-bbs-mounted="true"]`).count()
      )
      .toBe(1);
    expect(fixture.dataRequests.get(IDS.changed)).toBe(1);
    expect(fixture.dataRequests.get(IDS.dynamic)).toBe(1);
    await page.evaluate(() => document.querySelector<HTMLElement>('#owned')?.remove());
    await expect.poll(() => page.locator('#owned').count()).toBe(0);
    const foreign = await page.locator('[data-bbs-embed]').evaluateAll((nodes) =>
      nodes.map((node) => ({ marker: node.getAttribute('data-bbs-mounted'), text: node.shadowRoot?.textContent }))
    );
    expect(foreign.some((entry) => entry.text === 'foreign' && entry.marker === null)).toBe(true);
  });
});


for (const profile of ['slow-3g', 'dropped-connection'] as const) {
  test(`mobile ${profile}: one beacon, image fallback, renderer failure visibility`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await routeFixture(page);
    if (profile === 'slow-3g') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 50000, uploadThroughput: 50000, connectionType: 'cellular3g' });
    }
    const beacons: Record<string, unknown>[] = [];
    await page.route('**/api/v1/widget-timing', async route => {
      beacons.push(route.request().postDataJSON());
      await route.fulfill({ status: 204 });
    });
    await page.route('**/widget.js', async route => {
      if (profile === 'dropped-connection') return route.abort('connectionreset');
      await new Promise(resolve => setTimeout(resolve, 2000));
      await route.fulfill({ contentType: 'application/javascript', body: bundle });
    });
    await page.route('**/mobile.html', route => route.fulfill({ contentType:'text/html', body:
      Array.from({length:9}, () => `<div data-bbs-embed="${IDS.static}"></div>`).join('') +
      `<script async src="${API_ORIGIN}/api/embeds/widget/${IDS.static}/data.js"></script><script async src="${API_ORIGIN}/widget.js"></script>`
    }));
    await page.goto(API_ORIGIN + '/mobile.html');
    if (profile === 'slow-3g') {
      await waitForMounts(page, 9);
      await expect(page.locator('[data-bbs-embed]').first()).toContainText('image unavailable');
      await page.screenshot({path:'test-results/dev247-mobile-fallback.png'});
    }
    // Flush this document's observation without waiting 30 real seconds.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect.poll(() => beacons.length).toBe(1);
    const widgets = beacons[0].widgets as { rendererMissing: boolean; imageFailures: number }[];
    expect(widgets[0].rendererMissing).toBe(profile === 'dropped-connection');
    if (profile === 'slow-3g') expect(widgets[0].imageFailures).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect(beacons).toHaveLength(1);
  });
}


test('image retry recovers after one transient failure', async ({ page }) => {
  await routeFixture(page);
  let initial = 0, retries = 0;
  await page.route('https://images.example/**', async route => {
    if (!route.request().url().includes('bbs_retry=1')) {
      initial++; return route.abort('connectionreset');
    }
    retries++;
    await route.fulfill({ contentType:'image/png', body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=', 'base64') });
  });
  await page.route('**/recovery.html', route => route.fulfill({contentType:'text/html',body:
    `<div data-bbs-embed="${IDS.static}"></div><script async src="${API_ORIGIN}/api/embeds/widget/${IDS.static}/data.js"></script><script async src="${API_ORIGIN}/widget.js"></script>`}));
  await page.goto(API_ORIGIN+'/recovery.html');
  await waitForMounts(page,1);
  await expect.poll(()=>retries).toBe(2);
  await expect.poll(()=>page.locator('[data-bbs-embed]').evaluate(el=>Array.from(el.shadowRoot!.querySelectorAll('img')).every(img=>img.complete && img.naturalWidth>0))).toBe(true);
  expect(initial).toBe(2);
  await expect(page.locator('[data-bbs-embed]')).not.toContainText('image unavailable');
});
