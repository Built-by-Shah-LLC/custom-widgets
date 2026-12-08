import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ghlConfig, GhlError } from './config';

export function randomSecret() { return randomBytes(32).toString('hex'); }
export function digest(value: string) { return createHash('sha256').update(value).digest('hex'); }

// AAD binds ciphertext to the app and company, preventing row substitution.
export function encryptTokens(tokens: { access_token: string; refresh_token: string }, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ghlConfig().key, iv);
  cipher.setAAD(Buffer.from(context));
  const payload = Buffer.concat([cipher.update(JSON.stringify({ access_token: tokens.access_token,
    refresh_token: tokens.refresh_token }), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), payload.toString('base64')].join('.');
}

export function decryptTokens(value: string, context: string): { access_token: string; refresh_token: string } {
  try {
    const [version, iv, tag, payload, extra] = value.split('.');
    if (version !== 'v1' || !iv || !tag || !payload || extra) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', ghlConfig().key, Buffer.from(iv, 'base64'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    const decoded = JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload, 'base64')), decipher.final()]).toString('utf8'));
    if (typeof decoded.access_token !== 'string' || typeof decoded.refresh_token !== 'string') throw new Error();
    return decoded;
  } catch { throw new GhlError('credential_unavailable'); }
}
