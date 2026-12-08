import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
vi.mock('server-only', () => ({}));
import { authorizationUrl, ghlConfig } from './config';
import { decryptTokens, encryptTokens } from './crypto';
import { parseInstallEvent, readWebhookBody, signingKeys, verifyWebhook } from './webhook';

beforeEach(() => {
  vi.stubEnv('GHL_APP_ID', 'app'); vi.stubEnv('GHL_CLIENT_ID', 'client'); vi.stubEnv('GHL_CLIENT_SECRET', 'secret');
  vi.stubEnv('GHL_REDIRECT_URI', 'https://widgets.example/api/integrations/ghl/callback');
  vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 8).toString('base64'));
});
afterEach(() => vi.unstubAllEnvs());

describe('GHL credentials and consent', () => {
  it('requires an HTTPS callback at the fixed route and a 32-byte encryption key', () => {
    expect(ghlConfig().origin).toBe('https://widgets.example');
    vi.stubEnv('GHL_REDIRECT_URI', 'https://widgets.example/callback?next=https://evil.test');
    expect(ghlConfig).toThrow('not_configured');
    vi.stubEnv('GHL_REDIRECT_URI', 'http://widgets.example/api/integrations/ghl/callback');
    expect(ghlConfig).toThrow('not_configured');
  });
  it('sends state, scopes, and redirect but never the client secret', () => {
    const url = new URL(authorizationUrl('one-use-state'));
    expect(url.origin).toBe('https://marketplace.gohighlevel.com');
    expect(url.searchParams.get('state')).toBe('one-use-state');
    expect(url.searchParams.get('scope')).toContain('oauth.write');
    expect(url.searchParams.has('client_secret')).toBe(false);
  });
  it('encrypts with random IVs and rejects tampering, a changed key, or a substituted company', () => {
    const tokens = { access_token: 'private-access', refresh_token: 'private-refresh' };
    const encrypted = encryptTokens(tokens, 'app:company-a');
    expect(encrypted).not.toContain('private');
    expect(encryptTokens(tokens, 'app:company-a')).not.toBe(encrypted);
    expect(decryptTokens(encrypted, 'app:company-a')).toEqual(tokens);
    expect(() => decryptTokens(encrypted, 'app:company-b')).toThrow('credential_unavailable');
    expect(() => decryptTokens(encrypted.slice(0, -5) + 'AAAAA', 'app:company-a')).toThrow();
    vi.stubEnv('GHL_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    expect(() => decryptTokens(encrypted, 'app:company-a')).toThrow();
  });
});

describe('GHL webhook security', () => {
  const keys = generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  it('verifies exact raw bytes and rejects missing, invalid and modified signatures', () => {
    const body = Buffer.from('{ "type": "INSTALL" }');
    const signature = sign(null, body, keys.privateKey).toString('base64');
    expect(verifyWebhook(body, signature, [publicKey])).toBe(true);
    expect(verifyWebhook(Buffer.from('{"type":"INSTALL"}'), signature, [publicKey])).toBe(false);
    expect(verifyWebhook(body, null, [publicKey])).toBe(false);
    expect(verifyWebhook(body, 'N/A', [publicKey])).toBe(false);
  });
  it('retires the old public key at the documented rotation time', () => {
    expect(signingKeys(Date.parse('2026-12-20T00:00:00Z'))).toHaveLength(2);
    expect(signingKeys(Date.parse('2026-12-21T07:30:00Z'))).toHaveLength(1);
  });
  it('bounds request bodies even without Content-Length', async () => {
    await expect(readWebhookBody(new Request('https://widgets.example', { method: 'POST', body: 'x'.repeat(65537) }))).rejects.toThrow('payload_too_large');
  });
  it('rejects malformed lifecycle events and leaves unrelated events alone', () => {
    expect(parseInstallEvent(Buffer.from('{"type":"ContactCreate"}'))).toBeNull();
    expect(() => parseInstallEvent(Buffer.from('{"type":"UNINSTALL"}'))).toThrow('invalid_payload');
    const event = { type: 'UNINSTALL', webhookId: 'event', appId: 'app', companyId: 'company', installType: 'Location', locationId: 'shop', timestamp: new Date().toISOString() };
    expect(parseInstallEvent(Buffer.from(JSON.stringify(event)))?.location).toBe('shop');
  });
});
