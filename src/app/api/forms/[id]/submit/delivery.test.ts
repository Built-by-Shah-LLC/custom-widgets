import { beforeEach, afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ callbacks: [] as Array<() => Promise<void>>, webhook: vi.fn(), email: vi.fn(), rpc: vi.fn(), from: vi.fn(), deliver: vi.fn() }));
vi.mock('next/server', async () => ({ ...await vi.importActual('next/server'), after: (cb: () => Promise<void>) => m.callbacks.push(cb) }));
vi.mock('@/lib/db', () => ({ supabase: { from: m.from, rpc: m.rpc } }));
vi.mock('@/lib/form-ghl-delivery', () => ({ deliverNextFormSubmission: m.deliver }));
vi.mock('@/lib/rate-limit', () => ({ clientIp: () => '127.0.0.1', createRateLimiter: () => () => false }));
vi.mock('@/lib/domain-utils', () => ({ AllowedDomainsUnavailableError: class extends Error {}, getAllowedDomains: async () => ['client.example'], getRequestOrigin: () => 'https://client.example', isOriginAllowed: () => true }));
vi.mock('@/lib/webhook-safety', () => ({ deliverWebhook: m.webhook }));
vi.mock('resend', () => ({ Resend: class { emails = { send: m.email }; } }));
import { POST } from './route';
const id = 'f3612ca6-8f49-4f0b-a687-96575cca2973';
const requestId = '00000000-0000-0000-0000-000000000003';
let row: Record<string, unknown>;
let business: Record<string, unknown>;
beforeEach(() => {
  vi.clearAllMocks(); m.callbacks.length = 0;
  vi.stubEnv('FORM_WIDGETS_ENABLED', 'true'); vi.stubEnv('DISABLE_EXTERNAL_DELIVERIES', 'false'); vi.stubEnv('RESEND_API_KEY', 'test'); vi.stubEnv('ALERT_FROM', 'test@example.invalid');
  row = { id, name: 'Test', published: true, business_id: 'business', updated_at: '2026-12-14T12:00:00Z',
    ghl_field_mapping: { email: 'email' }, store_submissions: false, submit_webhook_url: 'https://example.com/hook', submit_email: 'test@example.invalid',
    steps: [{ id: 'step', fields: [{ id: 'email', type: 'email', label: 'Email', required: true }, { id: 'campaign', type: 'hidden', label: 'Campaign', defaultValue: 'widget' }] }] };
  business = { ghl_location_id: 'correct-shop', ghl_submission_field_id: 'summary' };
  m.from.mockImplementation((table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'form_widgets' ? row : business, error: null }) }) }) }));
  m.rpc.mockResolvedValue({ data: { id: 'saved-lead', duplicate: false }, error: null });
  m.webhook.mockResolvedValue(undefined); m.email.mockResolvedValue({ error: null }); m.deliver.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());
async function submit(extra = {}) { return POST(new Request('https://app.example/api/forms/id/submit', { method: 'POST', body: JSON.stringify({ requestId, answers: { email: 'test@example.invalid' }, ...extra }) }), { params: Promise.resolve({ id }) }); }
it('always saves and queues the business destination before acknowledging or delivering', async () => {
  const response = await submit({ locationId: 'attacker-shop' });
  expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, submissionId: 'saved-lead' });
  expect(m.rpc).toHaveBeenCalledWith('form_accept_submission', expect.objectContaining({ p_request: requestId, p_location: 'correct-shop', p_payload: expect.objectContaining({ email: 'test@example.invalid', locationId: 'correct-shop' }) }));
  const content = JSON.parse(m.rpc.mock.calls[0][1].p_payload.customFields[0].fieldValue);
  expect(content.answers).toEqual({ email: 'test@example.invalid', campaign: 'widget' });
  expect(m.deliver).not.toHaveBeenCalled(); expect(m.webhook).not.toHaveBeenCalled();
  await m.callbacks[0](); expect(m.deliver).toHaveBeenCalledWith('saved-lead'); expect(m.webhook).toHaveBeenCalledOnce(); expect(m.email).toHaveBeenCalledOnce();
});
it('does not acknowledge storage failure or start external work', async () => {
  m.rpc.mockResolvedValue({ error: { message: 'unavailable' } });
  expect((await submit()).status).toBe(503); expect(m.callbacks).toHaveLength(0);
});
it('refuses drafts, absent mappings, invalid answers and missing idempotency keys', async () => {
  row.published = false; expect((await submit()).status).toBe(404);
  row.published = true; business.ghl_location_id = null; expect((await submit()).status).toBe(503);
  expect((await submit({ answers: { email: 'invalid' } })).status).toBe(400);
  expect((await submit({ requestId: null })).status).toBe(400);
  expect(m.rpc).not.toHaveBeenCalled();
});
it('does not repeat optional notifications on idempotent replay', async () => {
  m.rpc.mockResolvedValue({ data: { id: 'saved-lead', duplicate: true } });
  expect((await submit()).status).toBe(200); await m.callbacks[0](); expect(m.webhook).not.toHaveBeenCalled(); expect(m.email).not.toHaveBeenCalled();
});

it('rejects stale schema and unknown answers before storage or notification', async () => {
  expect((await submit({ schemaFingerprint: 'stale' })).status).toBe(409);
  expect((await submit({ answers: { email: 'test@example.invalid', removedField: 'value' } })).status).toBe(409);
  expect(m.rpc).not.toHaveBeenCalled(); expect(m.callbacks).toHaveLength(0);
});

it('drops honeypot submissions without storing or notifying', async () => {
  row.honeypot_enabled = true;
  const response = await submit({ meta: { honeypot: 'spam' } });
  expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true });
  expect(m.rpc).not.toHaveBeenCalled(); expect(m.callbacks).toHaveLength(0);
});

it('validates required conditional fields only when visible and excludes hidden answers', async () => {
  row.steps = [{ id: 'step', fields: [
    { id: 'email', type: 'email', label: 'Email', required: true },
    { id: 'details', type: 'text', label: 'Details', required: true,
      visibilityRule: { field: 'email', operator: 'equals', value: 'show@example.invalid' } },
  ] }];
  expect((await submit({ answers: { email: 'show@example.invalid' } })).status).toBe(400);
  expect(m.rpc).not.toHaveBeenCalled();
  expect((await submit({ answers: { email: 'test@example.invalid', details: 'hidden stale answer' } })).status).toBe(200);
  expect(m.rpc.mock.calls[0][1].p_answers).toEqual({ email: 'test@example.invalid' });
});

it('awaits notification work and logs failures without losing the saved receipt', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    m.deliver.mockRejectedValue(new Error('provider unavailable'));
    m.webhook.mockRejectedValue(new Error('webhook unavailable'));
    let finishEmail!: (value: unknown) => void;
    m.email.mockImplementation(() => new Promise(resolve => { finishEmail = resolve; }));
    expect((await submit()).status).toBe(200);
    let finished = false;
    const delivery = m.callbacks[0]().then(() => { finished = true; });
    await vi.waitFor(() => expect(m.email).toHaveBeenCalledOnce());
    expect(finished).toBe(false);
    finishEmail({ error: { message: 'email unavailable' } });
    await delivery;
    expect(warn).toHaveBeenCalledWith('[form-submit] delivery queued for retry');
    expect(warn.mock.calls.some(([message]) => String(message).includes('webhook delivery failed'))).toBe(true);
    expect(error).toHaveBeenCalledWith('[form-submit] Resend error:', { message: 'email unavailable' });
  } finally { warn.mockRestore(); error.mockRestore(); }
});

it('does not send optional notifications when external deliveries are disabled', async () => {
  vi.stubEnv('DISABLE_EXTERNAL_DELIVERIES', 'true');
  expect((await submit()).status).toBe(200); await m.callbacks[0]();
  expect(m.webhook).not.toHaveBeenCalled(); expect(m.email).not.toHaveBeenCalled();
});
