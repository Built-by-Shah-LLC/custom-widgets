import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';

let script: string, css: string;
test.beforeAll(async () => {
  const result = await build({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {WidgetEditor} from './src/components/editor/WidgetEditor';
    import {CarouselEditor} from './src/components/editor/CarouselEditor';
    import {BeforeAfterEditor} from './src/components/editor/BeforeAfterEditor';
    import {FormEditor} from './src/components/editor/FormEditor';
    import {defaultWidgetConfig} from './src/lib/widget-config';
    import {defaultBeforeAfterConfig} from './src/lib/before-after-config';
    import {defaultFormConfig} from './src/lib/form-config';
    const kind=new URL(location.href).searchParams.get('kind');
    const Component={badge:WidgetEditor,carousel:CarouselEditor,before:BeforeAfterEditor,form:FormEditor}[kind];
    const initialConfig=kind==='before'?defaultBeforeAfterConfig:kind==='form'?defaultFormConfig:defaultWidgetConfig;
    const item={widgetId:'00000000-0000-0000-0000-000000000001',widgetName:'Mobile test widget',businessId:'business',placeId:'place',initialConfig,
      business:{name:'Example business',address:'Test address',averageRating:4.8,totalReviews:20},reviews:[{id:'review',authorName:'Test reviewer',rating:5,text:'A helpful review to check the mobile preview.',relativeTime:'a week ago'}]};
    createRoot(document.getElementById('root')).render(<Component items={[item]}/>);
  `, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{ name: 'next-fixture', setup(b) {
      b.onResolve({ filter: /^next\/(link|navigation)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: process.cwd(), contents: args.path === 'next/link'
        ? "import React from 'react'; export default function Link({children,...props}) {return <a {...props}>{children}</a>}"
        : 'export function useRouter(){return {replace(){},push(){}}}' }));
    } }],
  });
  script = result.outputFiles[0].text;
  const filename = path.resolve('src/app/globals.css');
  const source = readFileSync(filename, 'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components";');
  css = (await postcss([tailwindcss()]).process(source, { from: filename })).css;
});

async function openEditor(page: Page, kind: string) {
  const errors: string[] = [], saves: Record<string, unknown>[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css });
    if (url.pathname.startsWith('/api/')) {
      if (route.request().method() === 'PATCH') { saves.push(route.request().postDataJSON()); return route.fulfill({ json: { id: 'saved' } }); }
      return route.fulfill({ json: { businesses: [], submissions: [], locations: [], state: 'not_configured' } });
    }
    if (url.hostname !== 'widgets.example') return route.abort();
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><aside style="position:fixed;left:0;top:0;width:64px;height:100dvh;background:white;border-right:1px solid #ddd" aria-label="App sidebar">B</aside><main style="margin-left:64px;min-width:0"><div id="root"></div></main><script src="/fixture.js"></script></body></html>' });
  });
  await page.goto(`https://widgets.example/?kind=${kind}`);
  try { await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); }
  catch (error) { throw new Error(`${String(error)}; browser errors: ${errors.join('; ')}`); }
  return { errors, saves };
}

async function noClipping(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const panel = page.getByRole('region', { name: 'Widget settings' });
  expect(await panel.locator('.editor-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const clipped = await panel.locator('input:visible,select:visible,textarea:visible,button:visible').evaluateAll(elements => elements.filter(el => {
    const bounds = el.getBoundingClientRect(), panel = el.closest('section')!.getBoundingClientRect();
    return bounds.width > 0 && (bounds.left < panel.left - 1 || bounds.right > panel.right + 1);
  }).map(el => el.getAttribute('placeholder') || el.textContent || el.tagName));
  expect(clipped).toEqual([]);
}

for (const kind of ['badge', 'carousel', 'before', 'form']) {
  for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 1000 }]) {
    test(`${kind} editor controls, preview and save at ${viewport.width}px`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      const state = await openEditor(page, kind);
      const nav = page.getByRole('navigation', { name: 'Editor sections' });
      for (const button of await nav.getByRole('button').all()) {
        await button.click(); await expect(button).toHaveAttribute('aria-pressed', 'true');
        await noClipping(page);
      }
      await nav.getByRole('button', { name: 'Content', exact: true }).click();
      const input = page.getByRole('region', { name: 'Widget settings' }).locator('input[type=text]').first();
      await input.fill('Edited on mobile');
      if (viewport.width < 1024) {
        const preview = page.getByRole('button', { name: 'Preview', exact: true });
        expect((await preview.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await preview.focus(); await page.keyboard.press('Space');
        await expect(page.getByRole('region', { name: 'Widget settings' })).toBeHidden();
        await expect(page.getByRole('region', { name: 'Widget preview' })).toBeVisible();
        if (kind === 'carousel') {
          const author = page.getByRole('region', { name: 'Widget preview' }).getByText('Test reviewer', { exact: true }).first();
          await expect(author).toBeVisible();
          expect((await author.boundingBox())!.height).toBeGreaterThan(12);
        }
        await page.screenshot({ path: info.outputPath('preview.png'), fullPage: true });
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        await expect(input).toHaveValue('Edited on mobile');
      } else {
        await expect(page.getByRole('region', { name: 'Widget preview' })).toBeVisible();
        await expect(page.getByRole('group', { name: 'Editor view' })).toBeHidden();
      }
      const save = page.getByRole('button', { name: /^(Save Changes|Update Embed)$/ });
      await expect(save).toBeInViewport();
      expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await save.click(); await expect(page.getByRole('button', { name: 'Saved ✓' })).toBeVisible();
      expect(state.saves).toHaveLength(1); expect(state.saves[0].name).toBe('Edited on mobile');
      await page.screenshot({ path: info.outputPath('editor.png'), fullPage: true });
      expect(state.errors).toEqual([]);
    });
  }
}

test('form keeps input and preview state through view changes, rotation and a short viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page, 'form');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const choice = page.getByRole('region', { name: 'Widget preview' }).getByRole('checkbox').first();
  await choice.check();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: 'Steps', exact: true }).click();
  const heading = page.getByPlaceholder('Step heading').first();
  await heading.fill('Mobile step heading');
  await heading.focus();
  await page.setViewportSize({ width: 390, height: 400 });
  await heading.scrollIntoViewIfNeeded(); await expect(heading).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Update Embed' })).toBeInViewport();
  await noClipping(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(heading).toHaveValue('Mobile step heading');
  await expect(page.getByRole('region', { name: 'Widget preview' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Mobile step heading' })).toBeVisible();
  // Structural changes intentionally reset form preview state; a view toggle alone must not.
  await choice.check();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(choice).toBeChecked();
  await page.getByRole('region', { name: 'Widget preview' }).getByRole('button', { name: 'NEXT', exact: false }).click();
  await page.getByPlaceholder('Type your year, make, model here').fill('2023 test car');
  await page.getByRole('region', { name: 'Widget preview' }).getByRole('button', { name: 'NEXT', exact: false }).click();
  await page.getByRole('radio', { name: 'My own insurance', exact: true }).check();
  await page.getByRole('radio', { name: "Out of pocket (you're paying)", exact: true }).check();
  await expect(page.getByRole('radio', { name: 'My own insurance', exact: true })).not.toBeChecked();
});
