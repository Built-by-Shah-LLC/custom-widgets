import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
const m=vi.hoisted(()=>({auth:vi.fn(),from:vi.fn(),access:vi.fn(),fields:vi.fn()}));
vi.mock('@/lib/require-admin',()=>({requireAdmin:m.auth}));
vi.mock('@/lib/db',()=>({supabase:{from:m.from}}));
vi.mock('@/lib/ghl/service',()=>({accessForLocation:m.access}));
vi.mock('@/lib/ghl/contacts',()=>({submissionFields:m.fields}));
vi.mock('@/lib/form-ghl-delivery',()=>({deliverNextFormSubmission:vi.fn()}));
import { GET, PATCH } from './route';
import { GET as history, POST as retry } from '../submissions/route';
beforeEach(()=>vi.clearAllMocks());
it('protects business routing and saved submissions with admin authorization',async()=>{
 for(const status of [401,403]) {
  m.auth.mockResolvedValue({error:Response.json({error:'denied'},{status})});
  for(const handler of [GET,PATCH,history,retry]) expect((await handler(new Request('https://widgets.example/api/form-delivery/settings'))).status).toBe(status);
 }
 expect(m.from).not.toHaveBeenCalled();expect(m.access).not.toHaveBeenCalled();
});
it('rejects foreign-origin business updates and retries even for an admin',async()=>{
 m.auth.mockResolvedValue({error:null});
 for(const handler of [PATCH,retry]) expect((await handler(new Request('https://widgets.example/api/form-delivery/settings',{method:'POST',headers:{origin:'https://other.example'}}))).status).toBe(403);
 expect(m.from).not.toHaveBeenCalled();
});
