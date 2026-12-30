// Read-only widget rendering. Timing POSTs are captured, not sent to production.
// Usage: node scripts/verify-mobile-widget-release.mjs ORIGIN WIDGET_ID HOST [COOKIE_JAR]
import fs from 'node:fs';
import { chromium } from '@playwright/test';
const [origin, id, host, jar] = process.argv.slice(2);
if (!origin || !id || !host) throw new Error('Origin, widget ID and allowlisted hostname required');
const cookie = jar ? fs.readFileSync(jar,'utf8').split('\n').filter(x=>x.includes('\t')).map(line=>{
  const parts=line.trim().split('\t'); return parts[5]+'='+parts[6];
}).join('; ') : '';
const browser = await chromium.launch({headless:true});
const evidence=[];
fs.mkdirSync('reports/dev-246-247',{recursive:true});
try {
  for (const width of [390,1280]) {
    const context=await browser.newContext({viewport:{width,height:844}});
    if(cookie) await context.addCookies(cookie.split('; ').map(pair=>({name:pair.slice(0,pair.indexOf('=')),value:pair.slice(pair.indexOf('=')+1),url:origin,secure:true,sameSite:'None'})));
    const page=await context.newPage(); const beacons=[]; const errors=[];
    page.on('response',r=>{if(r.url().startsWith(origin) && r.status()>=400) console.log(JSON.stringify({path:new URL(r.url()).pathname,status:r.status()}))});
    page.on('requestfailed',r=>console.log(JSON.stringify({path:new URL(r.url()).pathname,failure:r.failure()}))); 
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(origin+'/**',async route=>{
      if(route.request().url().endsWith('/api/v1/widget-timing')) {
        beacons.push(route.request().postDataJSON()); return route.fulfill({status:204});
      }
      await route.continue({headers:{...route.request().headers(), ...(cookie ? {cookie} : {})}});
    });
    const url='https://'+host+'/__bbs_release_verification';
    await page.route(url, route=>route.fulfill({contentType:'text/html',body:
      '<!doctype html><title>Widget release verification</title>'+Array.from({length:9},()=>`<div data-bbs-embed="${id}"></div>`).join('')+
      `<script async src="${origin}/api/embeds/widget/${id}/data.js"></script><script async src="${origin}/widget.js"></script>`}));
    await page.goto(url,{waitUntil:'domcontentloaded'});
    try { await page.waitForFunction(()=>document.querySelectorAll('[data-bbs-mounted="true"]').length===9,{},{timeout:30000}); } catch (e) { console.log(JSON.stringify({errors})); throw e; }
    await page.waitForTimeout(2500);
    await page.screenshot({path:`reports/dev-246-247/widget-${width}.png`});
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(500);
    if(beacons.length!==1 || errors.length) throw new Error(JSON.stringify({width,beacons:beacons.length,errors}));
    evidence.push({width,mounted:9,beaconRequests:beacons.length,payload:beacons[0],errors});
    await context.close();
  }
  fs.writeFileSync('reports/dev-246-247/browser-evidence.json',JSON.stringify({origin,evidence},null,2));
  console.log(JSON.stringify({origin,checks:evidence.map(({width,mounted,beaconRequests,errors})=>({width,mounted,beaconRequests,errors}))}));
} finally { await browser.close(); }
