import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  createState: vi.fn(), consumeState: vi.fn(), connection: vi.fn(), saveConnection: vi.fn(), compareUpdate: vi.fn(),
  locations: vi.fn(), syncLocations: vi.fn(), exchangeCode: vi.fn(), refreshAgency: vi.fn(), installedLocations: vi.fn(), locationToken: vi.fn(),
}));
vi.mock('./store', () => ({ ghlStore: mocks }));
vi.mock('./api', () => mocks);
import { accessForLocation, agencyAccess, beginAuthorization, finishAuthorization, synchronizeLocations } from './service';
import { GHL_SCOPES } from './config';
import { decryptTokens, encryptTokens, digest } from './crypto';
import type { AgencyConnection } from './store';

let row: AgencyConnection;
const response = () => ({ access_token: 'new-access', refresh_token: 'new-refresh', userType: 'Company', companyId: 'company', expires_in: 86400, scope: GHL_SCOPES.join(' ') });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('GHL_APP_ID', 'app'); vi.stubEnv('GHL_CLIENT_ID', 'client'); vi.stubEnv('GHL_CLIENT_SECRET', 'secret');
  vi.stubEnv('GHL_REDIRECT_URI', 'https://widgets.example/api/integrations/ghl/callback');
  vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 8).toString('base64'));
  row = { connection_id: 'connection', revision: 'revision', app_id: 'app', company_id: 'company',
    encrypted_tokens: encryptTokens({ access_token: 'old-access', refresh_token: 'old-refresh' }, 'ghl:app:company'),
    expires_at: new Date(Date.now() - 1000).toISOString(), scopes: [...GHL_SCOPES], status: 'connected',
    refresh_started_at: null, connected_at: new Date().toISOString(), last_synced_at: new Date().toISOString(), needs_sync: false };
  mocks.connection.mockImplementation(async () => ({ ...row }));
  mocks.compareUpdate.mockImplementation(async (expected: AgencyConnection, update: Partial<AgencyConnection>) => {
    if (row.status !== expected.status || row.revision !== expected.revision || row.connection_id !== expected.connection_id) return false;
    row = { ...row, ...update }; return true;
  });
  mocks.refreshAgency.mockResolvedValue(response());
});
afterEach(() => vi.unstubAllEnvs());

describe('agency connection lifecycle', () => {
  it('stores hashes, never raw OAuth state or browser nonce', async () => {
    const result = await beginAuthorization('admin');
    const state = new URL(result.url).searchParams.get('state')!;
    expect(mocks.createState.mock.calls[0].slice(0, 3)).toEqual([digest(state), digest(result.browser), 'admin']);
  });
  it('rejects stale, replayed, or wrong-user consent before contacting GHL', async () => {
    mocks.consumeState.mockResolvedValue(false);
    await expect(finishAuthorization('other-admin', 'a'.repeat(64), 'b'.repeat(64), 'code', false)).rejects.toThrow('invalid_state');
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });
  it('consumes denial without exchanging a code', async () => {
    mocks.consumeState.mockResolvedValue(true);
    await expect(finishAuthorization('admin', 'a'.repeat(64), 'b'.repeat(64), null, true)).rejects.toThrow('access_denied');
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });
  it('stores only encrypted tokens after agency consent with all scopes', async () => {
    mocks.consumeState.mockResolvedValue(true); mocks.exchangeCode.mockResolvedValue(response());
    await finishAuthorization('admin', 'a'.repeat(64), 'b'.repeat(64), 'code', false);
    expect(mocks.saveConnection.mock.calls[0][0].company).toBe('company');
    expect(mocks.saveConnection.mock.calls[0][0].tokens).not.toContain('new-access');
  });
  it('rejects location-level installations and missing scopes', async () => {
    mocks.consumeState.mockResolvedValue(true);
    mocks.exchangeCode.mockResolvedValue({ ...response(), userType: 'Location' });
    await expect(finishAuthorization('admin', 'a'.repeat(64), 'b'.repeat(64), 'code', false)).rejects.toThrow('agency_required');
    mocks.exchangeCode.mockResolvedValue({ ...response(), scope: 'contacts.write' });
    await expect(finishAuthorization('admin', 'a'.repeat(64), 'b'.repeat(64), 'code', false)).rejects.toThrow('missing_scopes');
    expect(mocks.saveConnection).not.toHaveBeenCalled();
  });
  it('rotates tokens with a single database refresh owner under concurrent requests', async () => {
    const results = await Promise.allSettled([agencyAccess(), agencyAccess()]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(mocks.refreshAgency).toHaveBeenCalledTimes(1);
    expect(decryptTokens(row.encrypted_tokens, 'ghl:app:company').refresh_token).toBe('new-refresh');
  });
  it('requires reconnection after uncertain refresh outcome, never reuses the token', async () => {
    mocks.refreshAgency.mockRejectedValue(new Error('timeout'));
    await expect(agencyAccess()).rejects.toThrow('reconnect_required');
    await expect(agencyAccess()).rejects.toThrow('reconnect_required');
    expect(mocks.refreshAgency).toHaveBeenCalledTimes(1);
  });
  it('does not steal an abandoned refresh or overwrite a concurrent revocation', async () => {
    row.status = 'refreshing'; row.refresh_started_at = new Date(Date.now() - 180000).toISOString();
    await expect(agencyAccess()).rejects.toThrow('reconnect_required');
    expect(mocks.refreshAgency).not.toHaveBeenCalled();
    row.status = 'connected';
    mocks.refreshAgency.mockImplementation(async () => { row.status = 'revoked'; return response(); });
    await expect(agencyAccess()).rejects.toThrow(); expect(row.status).toBe('revoked');
  });
  it('does not reconcile a partial or failed provider list', async () => {
    mocks.installedLocations.mockRejectedValue(new Error('page 2 failed'));
    await expect(synchronizeLocations()).rejects.toThrow();
    expect(mocks.syncLocations).not.toHaveBeenCalled();
  });
  it('never requests a location token for a shop without installation permission', async () => {
    row.expires_at = new Date(Date.now() + 3600000).toISOString();
    mocks.locations.mockResolvedValue([{ location_id: 'shop', status: 'uninstalled' }]);
    await expect(accessForLocation('shop')).rejects.toThrow('location_not_authorized');
    expect(mocks.locationToken).not.toHaveBeenCalled();
  });
  it('requires reconnection after an encryption-key change', async () => {
    vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    await expect(agencyAccess()).rejects.toThrow('reconnect_required');
    expect(row.status).toBe('reconnect_required');
    expect(mocks.refreshAgency).not.toHaveBeenCalled();
  });
  it('does not return location access after a concurrent uninstall', async () => {
    row.expires_at = new Date(Date.now() + 3600000).toISOString();
    mocks.locations.mockResolvedValueOnce([{ location_id: 'shop', status: 'installed' }])
      .mockResolvedValueOnce([{ location_id: 'shop', status: 'uninstalled' }]);
    mocks.locationToken.mockResolvedValue({ access_token: 'location-secret' });
    await expect(accessForLocation('shop')).rejects.toThrow('location_not_authorized');
  });
});
