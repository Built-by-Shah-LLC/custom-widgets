import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({upload:vi.fn(),auth:vi.fn()}));
vi.mock('@/lib/require-admin', () => ({requireAdmin:mocks.auth}));
vi.mock('@/lib/db', () => ({supabase:{storage:{from:()=>({upload:mocks.upload,getPublicUrl:()=>({data:{publicUrl:'https://example.com/image.jpg'}})})}}}));
import { POST } from './route';
beforeEach(()=>{mocks.auth.mockResolvedValue({error:null});mocks.upload.mockResolvedValue({error:null});});
function req(bytes: Uint8Array, name: string, type: string) {
 const form=new FormData();form.set('file',new File([bytes as Uint8Array<ArrayBuffer>],name,{type}));
 return new Request('https://example.com/api/v1/uploads',{method:'POST',body:form});
}
it('rejects HTML falsely labeled PNG', async()=>{
 expect((await POST(req(new TextEncoder().encode('<html>bad</html>'),'x.png','image/png'))).status).toBe(415);
 expect(mocks.upload).not.toHaveBeenCalled();
});
it('derives MIME and extension from bytes', async()=>{
 expect((await POST(req(new Uint8Array([255,216,255,224]),'x.html','text/html'))).status).toBe(201);
 expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(/\.jpg$/),expect.any(File),expect.objectContaining({contentType:'image/jpeg'}));
});
it('rejects oversized files before storage',async()=>{
 expect((await POST(req(new Uint8Array(4.2*1024*1024),'x.jpg','image/jpeg'))).status).toBe(413);
 expect(mocks.upload).not.toHaveBeenCalled();
});
