import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { exchangeCode, installedLocations, locationToken, refreshAgency } from './api';

const token = { access_token: 'access', refresh_token: 'refresh', scope: 'oauth.readonly', expires_in: 86400 };
beforeEach(() => {
  vi.stubEnv('GHL_APP_ID', 'app'); vi.stubEnv('GHL_CLIENT_ID', 'client'); vi.stubEnv('GHL_CLIENT_SECRET', 'secret');
  vi.stubEnv('GHL_REDIRECT_URI', 'https://widgets.example/api/integrations/ghl/callback');
  vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 8).toString('base64'));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('GHL v3 contract', () => {
  it('exchanges and refreshes using form encoding and Company authorization', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(token)).mockResolvedValueOnce(Response.json(token));
    vi.stubGlobal('fetch', fetcher);
    await exchangeCode('code'); await refreshAgency('old-refresh');
    const first = fetcher.mock.calls[0][1];
    expect(first.headers.Version).toBe('v3');
    expect(first.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(first.body.get('user_type')).toBe('Company');
    expect(first.body.get('code')).toBe('code');
    expect(fetcher.mock.calls[1][1].body.get('refresh_token')).toBe('old-refresh');
    expect(first.redirect).toBe('error');
  });
  it('paginates the v3 installed-locations response and includes only installations', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ items: [{ _id: 'one', name: 'One', isInstalled: true }], pagination: { hasNextPage: true, nextPageToken: 'cursor' } }))
      .mockResolvedValueOnce(Response.json({ items: [{ _id: 'two', name: 'Two' }, { _id: 'no', name: 'No', isInstalled: false }], pagination: { hasNextPage: false } }));
    vi.stubGlobal('fetch', fetcher);
    expect(await installedLocations('access', 'company')).toEqual([{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }]);
    expect(fetcher.mock.calls[1][0]).toContain('/oauth/installed-locations?');
    expect(fetcher.mock.calls[1][0]).toContain('pageToken=cursor');
  });
  it('rejects repeating pagination instead of applying a partial location list', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({ items: [], pagination: { hasNextPage: true, nextPageToken: 'same' } }))));
    await expect(installedLocations('access', 'company')).rejects.toThrow('invalid_provider_response');
  });
  it('uses the v3 location-token path and rejects a different destination', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...token, locationId: 'wrong' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(locationToken('access', 'company', 'shop')).rejects.toThrow('invalid_provider_response');
    expect(fetcher.mock.calls[0][0]).toBe('https://services.leadconnectorhq.com/oauth/location-token');
  });
  it('redacts provider errors and does not retry token exchanges', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('secret token in error', { status: 400 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(exchangeCode('code')).rejects.toThrow('authorization_failed');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
