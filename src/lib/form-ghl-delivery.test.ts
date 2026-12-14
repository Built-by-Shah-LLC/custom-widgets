import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ rpc: vi.fn(), update: vi.fn(), access: vi.fn(), fields: vi.fn(), upsert: vi.fn(), eq: vi.fn() }));
vi.mock('./db', () => ({ supabase: { rpc: m.rpc, from: () => ({ update: m.update }) } }));
vi.mock('./ghl/service', () => ({ accessForLocation: m.access }));
vi.mock('./ghl/contacts', () => ({ submissionFields: m.fields, upsertFormContact: m.upsert }));
import { deliverNextFormSubmission } from './form-ghl-delivery';
import { GhlError } from './ghl/config';
const job = { submission_id: 'lead', location_id: 'correct-shop', lease_id: 'lease', attempts: 1, payload: { email: 'test@example.invalid', customFields: [{ id: 'summary', fieldValue: 'all answers' }] } };
beforeEach(() => {
  vi.clearAllMocks(); delete process.env.DISABLE_EXTERNAL_DELIVERIES;
  m.rpc.mockResolvedValue({ data: [job], error: null });
  m.update.mockReturnValue({ eq: m.eq });
  m.eq.mockReturnValue({ eq: m.eq, then: (resolve: (v: unknown) => void) => resolve({ error: null }) });
  m.access.mockResolvedValue('private-token'); m.fields.mockResolvedValue([{ id: 'summary' }]); m.upsert.mockResolvedValue('contact');
});
it('authorizes the saved destination and records provider contact receipt under its lease', async () => {
  expect(await deliverNextFormSubmission('lead')).toBe(true);
  expect(m.access).toHaveBeenCalledWith('correct-shop');
  expect(m.upsert).toHaveBeenCalledWith('private-token', 'correct-shop', job.payload);
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'delivered', contact_id: 'contact', lease_id: null }));
  expect(m.eq).toHaveBeenCalledWith('lease_id','lease');
});
it('retains failed authorization as retryable work without sending to another account', async () => {
  m.access.mockRejectedValue(new GhlError('location_not_authorized'));
  await deliverNextFormSubmission();
  expect(m.upsert).not.toHaveBeenCalled();
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', error_code: 'location_not_authorized', next_attempt_at: expect.any(String) }));
});
it('does not discard all-answer data if its custom field is absent', async () => {
  m.fields.mockResolvedValue([]); await deliverNextFormSubmission();
  expect(m.upsert).not.toHaveBeenCalled();
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'invalid_contact_configuration' }));
});
it('makes exhausted jobs visible for manual retry and respects the external-delivery stop switch', async () => {
  m.rpc.mockResolvedValue({ data: [{ ...job, attempts: 8 }] }); m.upsert.mockRejectedValue(new Error('sensitive provider message'));
  await deliverNextFormSubmission();
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'delivery_failed' }));
  vi.stubEnv('DISABLE_EXTERNAL_DELIVERIES', 'true'); m.rpc.mockClear();
  expect(await deliverNextFormSubmission()).toBe(false); expect(m.rpc).not.toHaveBeenCalled(); vi.unstubAllEnvs();
});
