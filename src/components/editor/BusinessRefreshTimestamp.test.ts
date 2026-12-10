// @vitest-environment jsdom
import {createElement,useState} from 'react';
import {afterEach,it,expect,vi} from 'vitest';
import {mount,cleanupMounted,actAndFlush,findButton,type MountedView} from '@/test-utils/react-dom';
import {BusinessRefreshTimestamp} from './BusinessRefreshTimestamp';
const views:MountedView[]=[];
afterEach(()=>{cleanupMounted(views);vi.unstubAllGlobals();});
it('changes business without showing a stale successful timestamp',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({last_successful_at:'2026-12-01T01:00:00Z'})).mockResolvedValueOnce(Response.json({last_successful_at:null}));
 vi.stubGlobal('fetch',fetcher);
 function Harness(){const [id,setId]=useState('first');return createElement('div',null,createElement('button',{onClick:()=>setId('second')},'Switch'),createElement(BusinessRefreshTimestamp,{key:id,businessId:id}));}
 const el=mount(createElement(Harness),views);await actAndFlush(()=>{});expect(el.querySelector('time')?.dateTime).toBe('2026-12-01T01:00:00Z');
 await actAndFlush(()=>findButton(el,'Switch').click());expect(el.textContent).toContain('No successful refresh recorded');expect(el.querySelector('time')).toBeNull();
 expect(fetcher.mock.calls[1][0]).toContain('/second/');
});
it('reloads persisted success after a refresh ends and handles read errors',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({last_successful_at:null})).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 function Harness(){const [busy,setBusy]=useState(false);return createElement('div',null,createElement('button',{onClick:()=>setBusy(x=>!x)},'Toggle'),createElement(BusinessRefreshTimestamp,{businessId:'first',busy}));}
 const el=mount(createElement(Harness),views);await actAndFlush(()=>{});expect(el.textContent).toContain('No successful refresh recorded');
 await actAndFlush(()=>findButton(el,'Toggle').click());expect(fetcher).toHaveBeenCalledTimes(1);
 await actAndFlush(()=>findButton(el,'Toggle').click());expect(fetcher).toHaveBeenCalledTimes(2);expect(el.textContent).toContain('Refresh date unavailable');
});
