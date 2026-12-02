import { afterEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({callbacks:[] as Array<()=>Promise<void>>,webhook:vi.fn(),email:vi.fn()}));
vi.mock('next/server',async()=>({...await vi.importActual('next/server'),after:(cb:()=>Promise<void>)=>m.callbacks.push(cb)}));
vi.mock('@/lib/db',()=>({supabase:{from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{id:'row',name:'Test'},error:null})})})})}}));
vi.mock('@/lib/domain-utils',()=>({AllowedDomainsUnavailableError:class extends Error {},getAllowedDomains:async()=>['client.example'],getRequestOrigin:()=> 'https://client.example',isOriginAllowed:()=>true}));
vi.mock('@/lib/webhook-safety',()=>({deliverWebhook:m.webhook}));
vi.mock('resend',()=>({Resend:class {emails={send:m.email};}}));
vi.mock('@/lib/form-config',()=>({formFromDbRow:()=>({steps:[],storeSubmissions:false,submitWebhookUrl:'https://example.com/hook',submitEmail:'test@example.com'}),validateAnswerShape:()=>null,summarizeAnswers:()=>({})}));
import { POST } from './route';
afterEach(()=>{vi.unstubAllEnvs();m.callbacks.length=0;});
it('keeps both deliveries inside an awaited after callback',async()=>{
 vi.stubEnv('FORM_WIDGETS_ENABLED','true');vi.stubEnv('DISABLE_EXTERNAL_DELIVERIES','false');vi.stubEnv('RESEND_API_KEY','test');vi.stubEnv('ALERT_FROM','test@example.com');
 m.webhook.mockResolvedValue(undefined);m.email.mockResolvedValue({error:null});
 const response=await POST(new Request('https://app.example/api/forms/id/submit',{method:'POST',body:JSON.stringify({answers:{}})}),{params:Promise.resolve({id:'f3612ca6-8f49-4f0b-a687-96575cca2973'})});
 expect(response.status).toBe(200);expect(m.webhook).not.toHaveBeenCalled();expect(m.email).not.toHaveBeenCalled();
 expect(m.callbacks).toHaveLength(1);await m.callbacks[0]();
 expect(m.webhook).toHaveBeenCalledOnce();expect(m.email).toHaveBeenCalledOnce();
});
