import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import { formToDbRow, defaultFormConfig, formSchemaFingerprint } from '../src/lib/form-config';
import { buildFormPayload } from '../src/lib/widget-public-payload';

const id = '00000000-0000-0000-0000-000000000001';
const config = { ...defaultFormConfig, steps: [
  { id: 'name-step', heading: 'Your name', fields: [{ id: 'name', label: 'Full name', type: 'text' as const, required: true }] },
  { id: 'email-step', heading: 'Your email', fields: [{ id: 'email', label: 'Email', type: 'email' as const, required: true }] },
], fontFamily: 'Arial' };
const row = { ...formToDbRow(config), id };
let settingsScript: string;
let css: string;
test.beforeAll(async () => {
  const bundle = await build({ stdin: { contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {FormDeliverySettings,FormSubmissionHistory} from './src/components/editor/FormDeliverySettings';
    function App(){const [config,setConfig]=useState(${JSON.stringify(config)});return <><FormDeliverySettings config={config} update={(key,value)=>setConfig(c=>({...c,[key]:value}))}/><FormSubmissionHistory widgetId="${id}"/></>};createRoot(document.getElementById('root')).render(<App/>);`, loader:'tsx', resolveDir:process.cwd() },
    bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},minify:true });
  settingsScript = bundle.outputFiles[0].text;
  const filename = path.resolve('src/app/globals.css');
  const source = readFileSync(filename,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/editor/FormDeliverySettings.tsx";\n@source "../components/editor/controls.tsx";');
  css = (await postcss([tailwindcss()]).process(source, {from:filename})).css;
});
async function embed(page: Page, failFirst = false, formRow: Record<string, unknown> = row) {
  const submissions: Record<string, unknown>[] = [];
  const errors: string[] = []; page.on('pageerror',e=>errors.push(e.message));
  let formLoads = 0;
  await page.route('**/*',async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/widget.js') return route.fulfill({contentType:'text/javascript',body:readFileSync('public/widget.js','utf8')});
    if (url.pathname === '/form-widget.js') { formLoads++; return route.fulfill({contentType:'text/javascript',body:readFileSync('public/form-widget.js','utf8')}); }
    if (url.pathname.endsWith('/submit')) {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status:204,headers:{'Access-Control-Allow-Origin':'https://client.example','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'} });
      submissions.push(route.request().postDataJSON());
      return route.fulfill({status:failFirst && submissions.length===1 ? 503 : 200,headers:{'Access-Control-Allow-Origin':'https://client.example'},json:{ok:true,submissionId:'saved-lead'}});
    }
    if (url.origin !== 'https://client.example') return route.abort();
    await route.fulfill({contentType:'text/html',body:`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:12px"><div data-bbs-embed="${id}"></div><script>window.__BBS_WIDGET_DATA_BY_ORIGIN__={'https://widgets.example':{'${id}':${JSON.stringify(buildFormPayload(formRow))}}};</script><script src="https://widgets.example/widget.js"></script></body></html>`});
  });
  await page.goto('https://client.example/form');
  return { submissions, errors, formLoads: () => formLoads };
}

test('native checkbox and radio choices update and submit in the Preact embed', async ({ page }) => {
  const state = await embed(page, false, { ...row, steps: [{ id: 'choices', heading: 'Choose options', fields: [
    { id: 'areas', type: 'checkbox-group', label: 'Areas', required: true, options: [{ id: 'front', label: 'Front' }, { id: 'rear', label: 'Rear' }] },
    { id: 'contact', type: 'radio', label: 'Contact method', required: true, options: [{ id: 'email', label: 'Email' }, { id: 'phone', label: 'Phone' }] },
  ] }] });
  await page.getByRole('checkbox', { name: 'Front', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Rear', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Rear', exact: true }).uncheck();
  await page.getByRole('radio', { name: 'Email', exact: true }).check();
  await page.getByRole('radio', { name: 'Phone', exact: true }).check();
  await expect(page.getByRole('radio', { name: 'Email', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'SUBMIT', exact: false }).click();
  await expect(page.getByText('Thank you!', { exact: true })).toBeVisible();
  expect(state.submissions[0].answers).toEqual({ areas: ['Front'], contact: 'Phone' });
  expect(state.errors).toEqual([]);
});
test('real lazy embed validates steps and submits the public fingerprint and stable request ID',async({page},info)=>{
  const state=await embed(page,true);
  await expect(page.getByLabel('Full name')).toBeVisible();
  await page.getByRole('button',{name:'NEXT',exact:false}).click();
  await expect(page.getByLabel('Full name')).toBeVisible();
  await page.getByLabel('Full name').fill('Test Lead');
  await page.getByRole('button',{name:'NEXT',exact:false}).click();
  await page.getByRole('textbox',{name:'Email',exact:true}).fill('test@example.invalid');
  await page.screenshot({path:info.outputPath('form.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'SUBMIT',exact:false}).click();
  await expect(page.getByRole('button',{name:/try again/i})).toBeVisible();
  await page.getByRole('button',{name:/try again/i}).click();
  await page.getByRole('button',{name:'SUBMIT',exact:false}).click();
  await expect(page.getByText('Thank you!',{exact:true})).toBeVisible();
  expect(state.submissions).toHaveLength(2);
  expect(state.submissions[0].requestId).toBe(state.submissions[1].requestId);
  expect(state.submissions[1]).toMatchObject({answers:{name:'Test Lead',email:'test@example.invalid'},schemaFingerprint:formSchemaFingerprint(row)});
  expect(state.submissions[1]).not.toHaveProperty('locationId');
  expect(state.formLoads()).toBe(1); expect(state.errors).toEqual([]);
});
test('admin can select the business destination, map fields and inspect a failed delivery',async({page},info)=>{
  const saves: unknown[]=[];
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/integrations/ghl/status') return route.fulfill({json:{state:'connected',locations:[{id:'correct-shop',name:'Authorized Shop',status:'installed'},{id:'uninstalled',name:'Removed Shop',status:'uninstalled'}]}});
    if(url.pathname==='/api/form-delivery/settings') {
      if(route.request().method()==='PATCH') {saves.push(route.request().postDataJSON());return route.fulfill({json:{ok:true}});}
      return route.fulfill({json:url.searchParams.has('location')?{fields:[{id:'summary',name:'Latest widget submission'}]}:{businesses:[{id:'business',name:'Test Business',ghl_location_id:null,ghl_submission_field_id:null}]}});
    }
    if(url.pathname==='/api/form-delivery/submissions') return route.fulfill({json:{submissions:[{id:'lead',created_at:'2026-12-14T12:00:00Z',summary:[{label:'Email',value:'test@example.invalid'}],form_ghl_deliveries:{status:'failed',attempts:8,error_code:'authorization_failed',contact_id:null,location_id:'correct-shop'}}]}});
    if(url.pathname==='/fixture.js') return route.fulfill({contentType:'text/javascript',body:settingsScript});
    if(url.pathname==='/fixture.css') return route.fulfill({contentType:'text/css',body:css});
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><main style="max-width:680px;margin:auto;padding:16px"><div id="root"></div></main><script src="/fixture.js"></script></body></html>'});
  });
  await page.goto('https://widgets.example/settings-fixture');
  await page.getByRole('combobox',{name:'Business',exact:true}).selectOption('business');
  await page.getByRole('combobox',{name:'GHL sub-account',exact:true}).selectOption('correct-shop');
  expect(await page.getByRole('combobox',{name:'GHL sub-account',exact:true}).locator('option').allTextContents()).not.toContain('Removed Shop');
  await page.getByRole('combobox',{name:'Full submission custom field',exact:true}).selectOption('summary');
  await page.getByRole('button',{name:'Save business destination'}).click();
  await expect(page.getByRole('status')).toContainText('Business destination saved');
  expect(saves).toEqual([{businessId:'business',locationId:'correct-shop',summaryFieldId:'summary'}]);
  await page.getByRole('combobox',{name:'GHL email',exact:true}).selectOption('email');
  await page.getByRole('combobox',{name:'GHL name',exact:true}).selectOption('name');
  await page.getByRole('button',{name:'Refresh submissions'}).click();
  await page.locator('summary').filter({hasText:'failed'}).click();
  await expect(page.getByText('authorization_failed',{exact:false})).toBeVisible();
  await page.screenshot({path:info.outputPath('delivery-settings.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
