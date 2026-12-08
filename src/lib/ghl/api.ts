import 'server-only';
import { GhlError, ghlConfig } from './config';

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  userType?: string;
  companyId?: string;
  locationId?: string;
}
export interface InstalledLocation { id: string; name: string }

async function request(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`https://services.leadconnectorhq.com${path}`, {
      ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json', Version: 'v3', ...init.headers },
    });
  } catch { throw new GhlError('provider_unavailable'); }
  // Never expose provider response bodies: OAuth errors can contain credentials.
  if (!response.ok) throw new GhlError(response.status === 401 || response.status === 400
    ? 'authorization_failed' : response.status === 429 ? 'rate_limited' : 'provider_unavailable');
  try {
    const result = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch { throw new GhlError('invalid_provider_response'); }
}

function token(value: Record<string, unknown>, refreshRequired = true): TokenResponse {
  if (typeof value.access_token !== 'string' || !value.access_token ||
      (refreshRequired && (typeof value.refresh_token !== 'string' || !value.refresh_token)) ||
      typeof value.expires_in !== 'number' || !Number.isFinite(value.expires_in) || value.expires_in <= 0 ||
      typeof value.scope !== 'string') throw new GhlError('invalid_provider_response');
  return value as unknown as TokenResponse;
}

export async function exchangeCode(code: string): Promise<TokenResponse> {
  const c = ghlConfig();
  return token(await request('/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret,
      grant_type: 'authorization_code', code, user_type: 'Company', redirect_uri: c.redirectUri }),
  }));
}

export async function refreshAgency(refreshToken: string): Promise<TokenResponse> {
  const c = ghlConfig();
  return token(await request('/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret,
      grant_type: 'refresh_token', refresh_token: refreshToken, user_type: 'Company', redirect_uri: c.redirectUri }),
  }));
}

export async function installedLocations(accessToken: string, companyId: string): Promise<InstalledLocation[]> {
  const result = new Map<string, InstalledLocation>();
  const visited = new Set<string>();
  let pageToken = '';
  // Bound a corrupt provider pagination loop; never treat a partial list as complete.
  for (let page = 0; page < 100; page++) {
    const query = new URLSearchParams({ companyId, appId: ghlConfig().appId, isInstalled: 'true', pageSize: '100' });
    if (pageToken) query.set('pageToken', pageToken);
    const data = await request(`/oauth/installed-locations?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!Array.isArray(data.items) || !data.pagination || typeof data.pagination !== 'object') throw new GhlError('invalid_provider_response');
    for (const item of data.items) {
      if (!item || typeof item._id !== 'string' || !item._id || typeof item.name !== 'string' ||
          (item.isInstalled !== undefined && typeof item.isInstalled !== 'boolean')) throw new GhlError('invalid_provider_response');
      // The endpoint is filtered by isInstalled=true; the response flag is optional in v3.
      if (item.isInstalled !== false) result.set(item._id, { id: item._id, name: item.name });
    }
    const pagination = data.pagination as Record<string, unknown>;
    if (pagination.hasNextPage === false) return [...result.values()];
    const next = pagination.nextPageToken;
    if (pagination.hasNextPage !== true || typeof next !== 'string' || !next || visited.has(next)) throw new GhlError('invalid_provider_response');
    visited.add(next); pageToken = next;
  }
  throw new GhlError('invalid_provider_response');
}

export async function locationToken(accessToken: string, companyId: string, locationId: string): Promise<TokenResponse> {
  const result = token(await request('/oauth/location-token', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ companyId, locationId }),
  }), false);
  if (result.locationId !== locationId) throw new GhlError('invalid_provider_response');
  return result;
}
