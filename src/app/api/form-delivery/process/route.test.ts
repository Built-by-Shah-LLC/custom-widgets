import { afterEach, expect, it, vi } from 'vitest';
const worker=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/form-ghl-delivery',()=>({deliverNextFormSubmission:worker}));
import { POST } from './route';
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
it('denies absent, weak and incorrect credentials without claiming work',async()=>{
 for(const secret of ['', 'short', 'a'.repeat(48)]) {
  vi.stubEnv('FORM_DELIVERY_WORKER_SECRET',secret);
  const response=await POST(new Request('https://widgets.example/api/form-delivery/process',{method:'POST',headers:{authorization:'Bearer wrong'}}));
  expect(response.status).toBe(401);
 }
 expect(worker).not.toHaveBeenCalled();
});
it('processes authenticated work and returns a sanitized failure',async()=>{
 const secret='a'.repeat(48);vi.stubEnv('FORM_DELIVERY_WORKER_SECRET',secret);
 const request=()=>new Request('https://widgets.example/api/form-delivery/process',{method:'POST',headers:{authorization:`Bearer ${secret}`}});
 worker.mockResolvedValue(true);expect(await (await POST(request())).json()).toEqual({processed:true});
 worker.mockRejectedValue(new Error('sensitive details'));expect(await (await POST(request())).json()).toEqual({error:'Queue unavailable'});
});
