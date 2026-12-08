import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GhlStatus } from '../src/lib/ghl/public-status';

let script: string;
let css: string;
test.beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {GhlConnectionPanel} from './src/components/GhlConnectionPanel';
      createRoot(document.getElementById('root')).render(<GhlConnectionPanel/>);`,
    loader: 'tsx', resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' }, minify: true,
  });
  script = bundle.outputFiles[0].text;
  const filename = path.resolve('src/app/globals.css');
  css = (await postcss([tailwindcss()]).process(readFileSync(filename, 'utf8'), { from: filename })).css;
});

const connected: GhlStatus = { state: 'connected', companyId: 'BuiltByShahAgencyExampleID', needsSync: false,
  locations: [
    { id: 'north-shop-id', name: 'Northside Collision Center', status: 'installed' },
    { id: 'south-shop-id', name: 'Southside Auto Body and Collision Repair', status: 'pending' },
    { id: 'old-shop-id', name: 'Previous Body Shop', status: 'uninstalled' },
  ] };

async function fixture(page: Page, initial: GhlStatus, query = '') {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let state = initial;
  const mutations: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://marketplace.gohighlevel.com') {
      await route.fulfill({ contentType: 'text/html', body: '<h1>Mock GHL consent screen</h1>' }); return;
    }
    if (url.origin !== 'https://widgets.example') { await route.abort(); return; }
    if (url.pathname === '/api/integrations/ghl/status') { await route.fulfill({ json: state }); return; }
    if (url.pathname === '/api/integrations/ghl/connect') {
      mutations.push(route.request().method());
      await route.fulfill({ json: { url: 'https://marketplace.gohighlevel.com/oauth/chooselocation?state=mock-state' } }); return;
    }
    if (url.pathname === '/api/integrations/ghl/sync') {
      mutations.push(route.request().method()); state = connected;
      await route.fulfill({ json: { ok: true } }); return;
    }
    if (url.pathname === '/fixture.js') { await route.fulfill({ contentType: 'text/javascript', body: script }); return; }
    if (url.pathname === '/fixture.css') { await route.fulfill({ contentType: 'text/css', body: css }); return; }
    await route.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><html lang="en"><head>
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>GHL Settings Fixture</title>
      <link rel="stylesheet" href="/fixture.css"></head><body><main style="max-width:960px;margin:32px auto;padding:0 16px">
      <h1 style="font-size:24px;font-weight:600;margin-bottom:24px">Settings</h1><div id="root"></div></main><script src="/fixture.js"></script></body></html>` });
  });
  await page.goto(`https://widgets.example/settings${query}`);
  return { errors, mutations };
}

test('setup pending is readable and cannot start consent', async ({ page }) => {
  const { errors, mutations } = await fixture(page, { state: 'not_configured', locations: [] });
  await expect(page.getByText('Setup pending', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect GHL', exact: true })).toBeDisabled();
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});

test('keyboard starts OAuth with POST and follows the approved GHL URL', async ({ page }) => {
  const { mutations, errors } = await fixture(page, { state: 'not_connected', locations: [] });
  const button = page.getByRole('button', { name: 'Connect GHL', exact: true });
  await expect(button).toBeEnabled();
  await page.keyboard.press('Tab'); await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Mock GHL consent screen' })).toBeVisible();
  expect(mutations).toEqual(['POST']); expect(errors).toEqual([]);
});

test('callback status and account refresh render without overflow', async ({ page }, testInfo) => {
  const { mutations, errors } = await fixture(page, { ...connected, locations: [], needsSync: true }, '?ghl=connected');
  await expect(page.getByRole('status')).toContainText('GoHighLevel is connected');
  expect(new URL(page.url()).searchParams.has('ghl')).toBe(false);
  await page.getByRole('button', { name: 'Refresh accounts' }).click();
  await expect(page.getByRole('list', { name: 'GHL sub-accounts' })).toBeVisible();
  await expect(page.getByText('Pending verification', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Authorized accounts updated.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Buttons have readable labels and usable hit targets; keyboard reachability is checked above.
  for (const button of await page.getByRole('button').all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    const contrast = await button.evaluate(element => {
      const style = getComputedStyle(element);
      const luminance = (color: string) => {
        const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => {
          const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const foreground = luminance(style.color), background = luminance(style.backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
  await page.screenshot({ path: testInfo.outputPath('ghl-connected.png'), fullPage: true });
  expect(mutations).toEqual(['POST']); expect(errors).toEqual([]);
});

test('revocation offers reconnection and blocks account refresh', async ({ page }) => {
  await fixture(page, { ...connected, state: 'revoked' }, '?ghl=access_denied');
  await expect(page.getByRole('alert')).toContainText('cancelled');
  await expect(page.getByRole('button', { name: 'Reconnect GHL' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Refresh accounts' })).toBeDisabled();
});

test('an unknown callback result shows a safe error without breaking Settings', async ({ page }) => {
  const { errors } = await fixture(page, { state: 'not_connected', locations: [] }, '?ghl=toString');
  await expect(page.getByRole('alert')).toHaveText('Unable to complete the GHL request. Please try again.');
  await expect(page.getByRole('button', { name: 'Connect GHL' })).toBeEnabled();
  expect(errors).toEqual([]);
});
