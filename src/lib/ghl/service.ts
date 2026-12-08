import 'server-only';
import { randomUUID } from 'node:crypto';
import { exchangeCode, installedLocations, locationToken, refreshAgency, type TokenResponse } from './api';
import { authorizationUrl, ghlConfig, GHL_SCOPES, GhlError } from './config';
import { decryptTokens, digest, encryptTokens, randomSecret } from './crypto';
import { ghlStore, type AgencyConnection } from './store';

export const STATE_COOKIE = '__Secure-bbs-ghl-state';
export const STATE_TTL_SECONDS = 600;
const context = (app: string, company: string) => `ghl:${app}:${company}`;
const expiry = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

function validateAgency(token: TokenResponse, companyId?: string) {
  if (token.userType !== 'Company' || !token.companyId ||
      (companyId && token.companyId !== companyId)) throw new GhlError('agency_required', 400);
  const scopes = token.scope.split(/\s+/).filter(Boolean);
  if (!GHL_SCOPES.every(scope => scopes.includes(scope))) throw new GhlError('missing_scopes', 400);
  return scopes;
}

export async function beginAuthorization(userId: string) {
  const state = randomSecret();
  const browser = randomSecret();
  const url = authorizationUrl(state);
  await ghlStore.createState(digest(state), digest(browser), userId, expiry(STATE_TTL_SECONDS));
  return { url, browser };
}

export async function finishAuthorization(userId: string, state: string | null, browser: string | undefined,
  code: string | null, denied: boolean) {
  if (!state || !/^[a-f0-9]{64}$/.test(state) || !browser || !/^[a-f0-9]{64}$/.test(browser)) {
    throw new GhlError('invalid_state', 400);
  }
  // A single atomic delete consumes consent BEFORE any provider request, including denial.
  if (!await ghlStore.consumeState(digest(state), digest(browser), userId)) throw new GhlError('invalid_state', 400);
  if (denied) throw new GhlError('access_denied', 400);
  if (!code || code.length > 4096) throw new GhlError('authorization_failed', 400);
  const config = ghlConfig();
  const response = await exchangeCode(code);
  const scopes = validateAgency(response);
  await ghlStore.saveConnection({ app: config.appId, company: response.companyId!,
    tokens: encryptTokens(response, context(config.appId, response.companyId!)),
    expires: expiry(response.expires_in), scopes, user: userId });
}

export async function agencyAccess(): Promise<{ row: AgencyConnection; accessToken: string }> {
  const config = ghlConfig();
  const row = await ghlStore.connection();
  if (!row || row.app_id !== config.appId) throw new GhlError('not_connected', 409);
  if (row.status === 'refreshing') {
    // Never reuse a refresh token after an abandoned request: it might already be rotated.
    if (Date.now() - Date.parse(row.refresh_started_at ?? '') > 120_000) {
      await ghlStore.compareUpdate(row, { status: 'reconnect_required' });
      throw new GhlError('reconnect_required', 409);
    }
    throw new GhlError('connection_busy', 409);
  }
  if (row.status !== 'connected') throw new GhlError('reconnect_required', 409);
  let tokens: ReturnType<typeof decryptTokens>;
  try { tokens = decryptTokens(row.encrypted_tokens, context(row.app_id, row.company_id)); }
  catch {
    await ghlStore.compareUpdate(row, { status: 'reconnect_required' });
    throw new GhlError('reconnect_required', 409);
  }
  if (Date.parse(row.expires_at) > Date.now() + 120_000) return { row, accessToken: tokens.access_token };

  const refreshing: AgencyConnection = { ...row, status: 'refreshing', refresh_started_at: new Date().toISOString() };
  if (!await ghlStore.compareUpdate(row, { status: refreshing.status, refresh_started_at: refreshing.refresh_started_at })) {
    throw new GhlError('connection_busy', 409);
  }
  try {
    const response = await refreshAgency(tokens.refresh_token);
    const scopes = validateAgency(response, row.company_id);
    const next: AgencyConnection = { ...refreshing, status: 'connected', refresh_started_at: null,
      revision: randomUUID(), scopes, expires_at: expiry(response.expires_in),
      encrypted_tokens: encryptTokens(response, context(row.app_id, row.company_id)) };
    if (!await ghlStore.compareUpdate(refreshing, { revision: next.revision, status: next.status,
      refresh_started_at: null, scopes, expires_at: next.expires_at, encrypted_tokens: next.encrypted_tokens })) {
      throw new GhlError('connection_changed', 409);
    }
    return { row: next, accessToken: response.access_token };
  } catch {
    // Includes unknown outcome and failed persistence. Do not blindly retry a single-use token.
    await ghlStore.compareUpdate(refreshing, { status: 'reconnect_required' });
    throw new GhlError('reconnect_required', 409);
  }
}

export async function synchronizeLocations() {
  const { row, accessToken } = await agencyAccess();
  const started = new Date().toISOString();
  try {
    const locations = await installedLocations(accessToken, row.company_id);
    await ghlStore.syncLocations(row.connection_id, started, locations);
  } catch (error) {
    if (error instanceof GhlError && error.code === 'authorization_failed') {
      await ghlStore.compareUpdate(row, { status: 'reconnect_required' });
    }
    throw error;
  }
}

/** Server-only integration seam for future lead delivery; no tokens are returned by an HTTP route. */
export async function accessForLocation(locationId: string) {
  let access = await agencyAccess();
  if (access.row.needs_sync || !access.row.last_synced_at || Date.parse(access.row.last_synced_at) < Date.now() - 300_000) {
    await synchronizeLocations();
    access = await agencyAccess();
  }
  const locations = await ghlStore.locations(access.row.connection_id);
  if (!locations.some(location => location.location_id === locationId && location.status === 'installed')) {
    throw new GhlError('location_not_authorized', 403);
  }
  const token = await locationToken(access.accessToken, access.row.company_id, locationId);
  const current = await ghlStore.connection();
  if (!current || current.connection_id !== access.row.connection_id || current.status !== 'connected') {
    throw new GhlError('connection_changed', 409);
  }
  const latest = await ghlStore.locations(current.connection_id);
  if (!latest.some(location => location.location_id === locationId && location.status === 'installed')) {
    throw new GhlError('location_not_authorized', 403);
  }
  return token.access_token;
}
