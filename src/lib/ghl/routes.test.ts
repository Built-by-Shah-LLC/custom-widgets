import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), begin: vi.fn(), finish: vi.fn(), sync: vi.fn(),
  connection: vi.fn(), locations: vi.fn(), installEvent: vi.fn(), verify: vi.fn(), after: vi.fn() }));
vi.mock('next/server', async original => ({ ...await original<object>(), after: mocks.after }));
vi.mock('@/lib/require-admin', () => ({ requireAdmin: mocks.auth }));
vi.mock('./service', () => ({ beginAuthorization: mocks.begin, finishAuthorization: mocks.finish,
  synchronizeLocations: mocks.sync, STATE_COOKIE: '__Secure-bbs-ghl-state', STATE_TTL_SECONDS: 600 }));
vi.mock('./store', () => ({ ghlStore: mocks }));
vi.mock('./webhook', async original => ({ ...await original<object>(), verifyWebhook: mocks.verify }));
import { POST as connect } from '@/app/api/integrations/ghl/connect/route';
import { GET as callback } from '@/app/api/integrations/ghl/callback/route';
import { GET as status } from '@/app/api/integrations/ghl/status/route';
import { POST as sync } from '@/app/api/integrations/ghl/sync/route';
import { POST as webhook } from '@/app/api/integrations/ghl/webhooks/route';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('GHL_APP_ID', 'app'); vi.stubEnv('GHL_CLIENT_ID', 'client'); vi.stubEnv('GHL_CLIENT_SECRET', 'secret');
  vi.stubEnv('GHL_REDIRECT_URI', 'https://widgets.example/api/integrations/ghl/callback');
  vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 8).toString('base64'));
  mocks.auth.mockResolvedValue({ user: { id: 'admin' } });
});
afterEach(() => vi.unstubAllEnvs());
const request = (origin?: string) => new Request('https://widgets.example/api/integrations/ghl/connect', {
  method: 'POST', headers: origin ? { origin } : {},
});

describe('GHL HTTP boundaries', () => {
  it.each(['GHL_APP_ID', 'GHL_CLIENT_ID', 'GHL_CLIENT_SECRET', 'GHL_REDIRECT_URI', 'GHL_TOKEN_ENCRYPTION_KEY'])(
    'leaves setup pending without touching storage or GHL when %s is missing', async variable => {
      vi.stubEnv(variable, '');
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await status();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ state: 'not_configured', locations: [] });
      }
      expect((await connect(request('https://widgets.example'))).status).toBe(503);
      expect((await sync(request('https://widgets.example'))).status).toBe(503);
      expect((await callback(new NextRequest('https://widgets.example/api/integrations/ghl/callback?state=a&code=b'))).status).toBe(503);
      expect((await webhook(new Request('https://widgets.example/api/integrations/ghl/webhooks', { method: 'POST', body: '{}' }))).status).toBe(503);
      for (const mock of [mocks.connection, mocks.locations, mocks.begin, mocks.finish, mocks.sync, mocks.installEvent]) {
        expect(mock).not.toHaveBeenCalled();
      }
    });
  it('requires admin auth before any credentials or status can be accessed', async () => {
    mocks.auth.mockResolvedValue({ error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    for (const response of [await connect(request()), await sync(request()), await status(),
      await callback(new NextRequest('https://widgets.example/api/integrations/ghl/callback?code=secret'))]) {
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(mocks.begin).not.toHaveBeenCalled(); expect(mocks.connection).not.toHaveBeenCalled();
    expect(mocks.finish).not.toHaveBeenCalled(); expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('rejects missing or foreign Origin on mutation endpoints', async () => {
    for (const origin of [undefined, 'https://evil.example']) {
      expect((await connect(request(origin))).status).toBe(403);
      expect((await sync(request(origin))).status).toBe(403);
    }
    expect(mocks.begin).not.toHaveBeenCalled(); expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('sets a short-lived secure HTTP-only state cookie and never returns the browser nonce in JSON', async () => {
    mocks.begin.mockResolvedValue({ url: 'https://marketplace.gohighlevel.com/oauth/chooselocation?state=state', browser: 'browser-secret' });
    const response = await connect(request('https://widgets.example'));
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')!;
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=lax', 'Max-Age=600', 'Path=/api/integrations/ghl']) expect(cookie).toContain(flag);
    expect(await response.text()).not.toContain('browser-secret');
  });
  it('uses only the configured callback origin, clears consent cookie and schedules account sync', async () => {
    const response = await callback(new NextRequest('https://evil.example/api/integrations/ghl/callback?state=state&code=secret&next=https://evil.example', {
      headers: { cookie: '__Secure-bbs-ghl-state=browser' },
    }));
    expect(mocks.finish).toHaveBeenCalledWith('admin', 'state', 'browser', 'secret', false);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://widgets.example/settings?ghl=connected#ghl');
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(mocks.after).toHaveBeenCalledOnce();
  });
  it('rejects duplicate state without exchanging and sanitizes provider errors', async () => {
    const duplicate = await callback(new NextRequest('https://widgets.example/api/integrations/ghl/callback?state=a&state=b&code=secret'));
    expect(duplicate.headers.get('location')).toContain('ghl=invalid_state');
    expect(mocks.finish).not.toHaveBeenCalled();
    mocks.finish.mockRejectedValue(new Error('private-client-secret'));
    const failed = await callback(new NextRequest('https://widgets.example/api/integrations/ghl/callback?state=a&code=secret'));
    expect(failed.headers.get('location')).toBe('https://widgets.example/settings?ghl=failed#ghl');
  });
  it('returns only public status fields and fails closed on unavailable storage', async () => {
    mocks.connection.mockResolvedValue({ app_id: 'app', company_id: 'company', status: 'connected',
      connection_id: 'id', encrypted_tokens: 'secretcipher', refresh_token: 'secretrefresh', revision: 'secret-revision' });
    mocks.locations.mockResolvedValue([{ location_id: 'shop', name: 'Body Shop', status: 'installed', extra: 'private' }]);
    const response = await status();
    expect(await response.json()).toEqual({ state: 'connected', companyId: 'company', locations: [{ id: 'shop', name: 'Body Shop', status: 'installed' }] });
    mocks.connection.mockRejectedValue(new Error('private database error'));
    const failed = await status(); expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ state: 'unavailable', locations: [] });
  });
  it('rejects unverified webhooks before database work, accepts documented minimal payloads, and retries storage failures', async () => {
    const incoming = () => new Request('https://widgets.example/api/integrations/ghl/webhooks', { method: 'POST', body: JSON.stringify({ type: 'UNINSTALL', appId: 'app', locationId: 'shop' }) });
    mocks.verify.mockReturnValue(false);
    expect((await webhook(incoming())).status).toBe(401);
    expect(mocks.installEvent).not.toHaveBeenCalled();
    mocks.verify.mockReturnValue(true); mocks.installEvent.mockResolvedValue(true);
    expect((await webhook(incoming())).status).toBe(200);
    expect(mocks.installEvent).toHaveBeenCalledWith({ id: null, type: 'UNINSTALL', app: 'app', company: null, location: 'shop', time: null });
    mocks.installEvent.mockRejectedValue(new Error('private-db-error'));
    const failure = await webhook(incoming()); expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain('private-db-error');
    expect(mocks.auth).not.toHaveBeenCalled();
  });
});
