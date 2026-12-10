import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const runId = '519cbe8c-cbaf-49dd-b2f1-d796c7dfbde5';
let script: string, css: string, shellClass: string;
test.beforeAll(async () => {
  shellClass = readFileSync('src/app/layout.tsx', 'utf8').match(/<main className="([^"]+)"/)?.[1] || '';
  if (!shellClass) throw new Error('Application shell class was not found');
  const bundle = await build({
    stdin: {
      contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {ReviewRefreshHistory} from './src/components/ReviewRefreshHistory';import {BusinessRefreshTimestamp} from './src/components/editor/BusinessRefreshTimestamp';
 const p=new URLSearchParams(location.search);createRoot(document.getElementById('root')).render(p.has('timestamp')?<BusinessRefreshTimestamp businessId="${runId}"/>:<ReviewRefreshHistory runId={p.has('detail')?'${runId}':undefined}/>);`,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    minify: true,
  });
  script = bundle.outputFiles[0].text;
  const filename = path.resolve('src/app/globals.css');
  css = (
    await postcss([tailwindcss()]).process(readFileSync(filename, 'utf8'), {
      from: filename,
    })
  ).css;
});
function run(n: number) {
  return {
    id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`,
    started_at: '2026-12-10T03:46:00Z',
    finished_at: '2026-12-10T04:46:00Z',
    heartbeat_at: '2026-12-10T04:46:00Z',
    source: 'scheduled',
    status: 'completed_with_errors',
    businesses: 113,
    successful: 107,
    warnings: 5,
    partial: 1,
    failed: 0,
    pending: 0,
    fetched: 16572,
    credits: 8780,
    image_failures: 15,
  };
}
async function fixture(
  page: Page,
  options: {
    detail?: boolean;
    ready?: boolean;
    fail?: boolean;
    empty?: boolean;
    timestamp?: boolean;
  } = {},
) {
  const requests: URL[] = [];
  let posts = 0;
  let fail = options.fail;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://widgets.example') {
      await route.abort();
      return;
    }
    if (url.pathname.endsWith('/refresh-status')) {
      await route.fulfill({
        json: {
          last_successful_at: options.empty ? null : '2026-12-10T03:46:00Z',
        },
      });
      return;
    }
    if (url.pathname.startsWith('/api/v1/review-refreshes')) {
      if (route.request().method() === 'POST') {
        posts++;
        await route.fulfill({
          status: 202,
          json: { run_id: runId, message: 'Worker requested.' },
        });
        return;
      }
      requests.push(url);
      if (fail) {
        fail = false;
        await route.fulfill({
          status: 503,
          json: { error: 'Temporary history failure' },
        });
        return;
      }
      const cursor = url.searchParams.get('cursor'),
        q = url.searchParams.get('q'),
        status = url.searchParams.get('status');
      let items: unknown[] = options.detail
        ? Array.from({ length: 25 }, (_, i) => ({
            id: String(i),
            business_name: `Business ${String(i).padStart(2, '0')}`,
            outcome: i === 0 ? 'partial' : 'complete',
            status: i === 0 ? 'partial' : 'complete',
            target: 500,
            fetched: i === 0 ? 0 : 500,
            image_failures: 0,
            error: i === 0 ? 'missing_next_page_token' : 'target_reached',
            started_at: null,
            completed_at: '2026-12-10T03:46:00Z',
            widgets: [],
          }))
        : Array.from({ length: 25 }, (_, i) => run(i));
      if (cursor)
        items = options.detail
          ? [
              {
                id: 'last',
                business_name: 'Last Business',
                outcome: 'warnings',
                target: 100,
                fetched: 100,
                image_failures: 2,
                widgets: [],
              },
            ]
          : [run(25)];
      if (q || status || options.empty) items = [];
      await route.fulfill({
        json: {
          items,
          next_cursor:
            cursor || q || status || options.empty
              ? null
              : { id: runId, at: '2026-12-10T03:46:00Z', name: 'Business 24' },
          meta: {
            trigger_ready: options.ready ?? true,
            next_cycle_at: '2026-12-20T03:46:00Z',
            ...(options.detail ? { run: run(1), executions: [] } : {}),
          },
        },
      });
      return;
    }
    await route.fulfill({
      contentType: 'text/html',
      body: `<html><head><style>${css}</style></head><body><div class="flex min-h-screen"><aside class="fixed left-0 w-16"></aside><main id="root" class="${shellClass}"></main></div><script>${script}</script></body></html>`,
    });
  });
  await page.goto(
    `https://widgets.example/${options.detail ? '?detail=1' : options.timestamp ? '?timestamp=1' : ''}`,
  );
  return { requests, errors, posts: () => posts };
}
test('loads further pages on scroll without duplicate rows and resets filters', async ({
  page,
}) => {
  const f = await fixture(page);
  await expect(page.locator('tbody tr')).toHaveCount(25);
  await page
    .getByRole('button', { name: 'Load more' })
    .scrollIntoViewIfNeeded();
  await expect(page.locator('tbody tr')).toHaveCount(26);
  expect(f.requests.filter((x) => x.searchParams.has('cursor'))).toHaveLength(
    1,
  );
  await page.getByRole('searchbox').fill('unmatched');
  await expect(
    page.getByText('No refresh cycles match these filters.'),
  ).toBeVisible();
  expect(f.requests.at(-1)?.searchParams.has('cursor')).toBe(false);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(25);
  expect(f.errors).toEqual([]);
});
test('requires confirmation and sends one immediate start request', async ({
  page,
}) => {
  const f = await fixture(page);
  await page
    .getByRole('button', { name: 'Refresh all businesses', exact: true })
    .click();
  expect(f.posts()).toBe(0);
  await page
    .getByRole('button', { name: 'Start refresh', exact: true })
    .click();
  await expect(page.getByText('Worker requested.')).toBeVisible();
  expect(f.posts()).toBe(1);
  expect(f.errors).toEqual([]);
});
test('shows disabled configuration state without issuing a request', async ({
  page,
}) => {
  const f = await fixture(page, { ready: false });
  await expect(
    page.getByRole('button', { name: 'Refresh all businesses', exact: true }),
  ).toBeDisabled();
  await expect(page.getByText(/Manual start is not configured/)).toBeVisible();
  expect(f.posts()).toBe(0);
});
test('shows readable business exceptions, filters and scrollable mobile tables', async ({
  page,
}, info) => {
  const f = await fixture(page, { detail: true });
  await expect(
    page.getByText('Provider stopped pagination before the review target.'),
  ).toBeVisible();
  await expect(
    page.getByText('107 completed without image warnings', { exact: false }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/refresh-detail-${info.project.name}.png`,
    fullPage: false,
  });
  await page.getByRole('combobox', { name: 'Status' }).selectOption('partial');
  await expect(
    page.getByText('No businesses match these filters.'),
  ).toBeVisible();
  expect(f.requests.at(-1)?.searchParams.get('status')).toBe('partial');
  expect(f.errors).toEqual([]);
});
test('recovers from failed page reads', async ({ page }) => {
  await fixture(page, { fail: true });
  await expect(page.getByRole('alert')).toContainText(
    'Temporary history failure',
  );
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(25);
});
test('renders the persisted successful refresh timestamp', async ({ page }) => {
  await fixture(page, { timestamp: true });
  await expect(page.getByText(/Last successful review refresh:/)).toBeVisible();
  await expect(page.locator('time')).toHaveAttribute(
    'datetime',
    '2026-12-10T03:46:00Z',
  );
});
test('does not invent a successful date', async ({ page }) => {
  await fixture(page, { timestamp: true, empty: true });
  await expect(page.getByText('No successful refresh recorded')).toBeVisible();
  await expect(page.locator('time')).toHaveCount(0);
});
