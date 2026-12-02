import { expect, it, vi } from 'vitest';
const getUser=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser}})}));
import { requireAdmin } from './require-admin';
it('distinguishes anonymous, non-admin, and explicit admin',async()=>{
 for(const [user,status] of [[null,401],[{app_metadata:{},user_metadata:{role:'admin'}},403],[{app_metadata:{role:'admin'}},200]] as const){
 getUser.mockResolvedValue({data:{user}});const result=await requireAdmin();expect(result.error?.status??200).toBe(status);
 }
});
