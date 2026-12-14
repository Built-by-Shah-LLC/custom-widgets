import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
const m=vi.hoisted(()=>({from:vi.fn(),access:vi.fn(),fields:vi.fn()}));
vi.mock('./db',()=>({supabase:{from:m.from}}));
vi.mock('./ghl/service',()=>({accessForLocation:m.access}));
vi.mock('./ghl/contacts',()=>({submissionFields:m.fields}));
import { formPublicationError } from './form-publication-validation';
const form={published:true,business_id:'business',ghl_field_mapping:{email:'email'},steps:[{id:'step',fields:[{id:'email',type:'email',required:true}]}]};
beforeEach(()=>{
 vi.clearAllMocks();m.from.mockReturnValue({select:()=>({eq:()=>({maybeSingle:async()=>({data:{ghl_location_id:'shop',ghl_submission_field_id:'summary'}})})})});
 m.access.mockResolvedValue('token');m.fields.mockResolvedValue([{id:'summary'}]);
});
it('allows incomplete drafts but requires business identity and unconditional contact mapping to publish',async()=>{
 expect(await formPublicationError({published:false})).toBeNull();expect(m.from).not.toHaveBeenCalled();
 expect(await formPublicationError({...form,business_id:null})).toContain('business');
 expect(await formPublicationError({...form,ghl_field_mapping:{}})).toContain('required');
});
it('requires installed-account authorization and a valid custom field belonging to the destination',async()=>{
 expect(await formPublicationError(form)).toBeNull();expect(m.access).toHaveBeenCalledWith('shop');expect(m.fields).toHaveBeenCalledWith('token','shop');
 m.fields.mockResolvedValue([{id:'foreign-field'}]);expect(await formPublicationError(form)).toContain('custom field');
 m.access.mockRejectedValue(new Error('secret'));expect(await formPublicationError(form)).toContain('Connect GHL');
});
