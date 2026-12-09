import 'server-only';

export const GHL_SCOPES = [
  'oauth.readonly', 'oauth.write', 'locations.readonly', 'contacts.readonly',
  'contacts.write', 'locations/customFields.readonly', 'surveys.readonly',
] as const;

export class GhlError extends Error {
  constructor(public readonly code: string, public readonly status = 503) {
    super(code);
  }
}

export function ghlConfig() {
  const clientId = process.env.GHL_CLIENT_ID?.trim();
  const clientSecret = process.env.GHL_CLIENT_SECRET?.trim();
  const appId = process.env.GHL_APP_ID?.trim();
  const redirectUri = process.env.GHL_REDIRECT_URI?.trim();
  const key = process.env.GHL_TOKEN_ENCRYPTION_KEY?.trim();
  if (!clientId || !clientSecret || !appId || !redirectUri || !key) {
    throw new GhlError('not_configured');
  }
  let redirect: URL;
  try { redirect = new URL(redirectUri); } catch { throw new GhlError('not_configured'); }
  if (redirect.protocol !== 'https:' || redirect.username || redirect.password ||
      redirect.search || redirect.hash || redirect.pathname !== '/api/integrations/ghl/callback' ||
      !/^[A-Za-z0-9+/]{43}=$/.test(key) || Buffer.from(key, 'base64').length !== 32) {
    throw new GhlError('not_configured');
  }
  return { clientId, clientSecret, appId, redirectUri, origin: redirect.origin, key: Buffer.from(key, 'base64') };
}

export function isGhlConfigured(): boolean {
  try { ghlConfig(); return true; } catch { return false; }
}

export function authorizationUrl(state: string): string {
  const config = ghlConfig();
  const url = new URL('https://marketplace.gohighlevel.com/oauth/chooselocation');
  url.search = new URLSearchParams({
    response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri,
    scope: GHL_SCOPES.join(' '), state,
  }).toString();
  return url.toString();
}
