import { afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { submissionFields, upsertFormContact } from './contacts';
afterEach(() => vi.unstubAllGlobals());
it('upserts only the authorized destination with duplicate creation disabled and no tag/DND replacement', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ contact: { id: 'contact', locationId: 'shop' } })); vi.stubGlobal('fetch', fetcher);
  expect(await upsertFormContact('token','shop',{ email: 'test@example.invalid', locationId: 'forged' })).toBe('contact');
  const sent = JSON.parse(fetcher.mock.calls[0][1].body);
  expect(sent).toEqual({ email: 'test@example.invalid', locationId: 'shop', createNewIfDuplicateAllowed: false });
  fetcher.mockResolvedValue(Response.json({ contact: { id: 'contact', locationId: 'wrong' } }));
  await expect(upsertFormContact('token','shop',{})).rejects.toThrow();
});
it('accepts only contact large-text fields and sanitizes provider errors', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({customFields:[{id:'good',name:'Submission',dataType:'LARGE_TEXT',model:'contact'},{id:'wrong',name:'Other',dataType:'TEXT'},{id:'opportunity',name:'Wrong model',dataType:'LARGE_TEXT',model:'opportunity'}]})); vi.stubGlobal('fetch',fetcher);
  expect(await submissionFields('token','shop')).toEqual([expect.objectContaining({id:'good'})]);
  fetcher.mockResolvedValue(new Response('secret provider detail',{status:429}));
  await expect(upsertFormContact('token','shop',{})).rejects.toMatchObject({code:'rate_limited'});
});
