import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';
import { safeHttpUrl, safePattern } from './form-safety';
const blocked = new BlockList();
for (const [ip, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as const) blocked.addSubnet(ip, prefix, 'ipv4');
const global6 = new BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001::', 23, 'ipv6'); blocked.addSubnet('2001:db8::', 32, 'ipv6'); blocked.addSubnet('2002::', 16, 'ipv6'); blocked.addSubnet('3fff::', 20, 'ipv6');
export function publicIp(ip: string): boolean {
  const family = isIP(ip);
  return family === 4 ? !blocked.check(ip, 'ipv4') : family === 6 && global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}
export async function validateWebhook(value: string) {
  const safe = safeHttpUrl(value);
  if (!safe) throw new Error('Invalid webhook URL');
  const url = new URL(safe);
  if (url.protocol !== 'https:' || (url.port && url.port !== '443')) throw new Error('Webhook requires HTTPS port 443');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(host, { all: true }),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS timeout')), 5000); }),
  ]).finally(() => clearTimeout(timer));
  if (!addresses.length || addresses.some(a => !publicIp(a.address))) throw new Error('Webhook destination must be a public IP');
  return { url, address: addresses[0] };
}
export async function deliverWebhook(value: string, payload: Record<string, unknown>) {
  const { url, address } = await validateWebhook(value);
  // Pin the validated DNS answer during connection to prevent DNS rebinding.
  // https.request does not follow redirects.
  await new Promise<void>((resolve, reject) => {
    const req = request(url, {
      family: address.family,
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
    }, res => {
      res.resume();
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve();
      else reject(new Error(`Webhook status ${res.statusCode}`));
    });
    const timer = setTimeout(() => req.destroy(new Error('Webhook timeout')), 5000);
    req.on('close', () => clearTimeout(timer)); req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}
export async function formWriteError(body: Record<string, unknown>): Promise<string | null> {
  for (const key of ['success_redirect_url', 'logo_link_url']) {
    if (body[key] && !safeHttpUrl(body[key])) return `Invalid ${key}`;
  }
  if (body.submit_webhook_url) {
    try { await validateWebhook(String(body.submit_webhook_url)); } catch { return 'Unsafe webhook URL'; }
  }
  if (body.steps !== undefined) {
    if (!Array.isArray(body.steps)) return 'Invalid steps';
    for (const step of body.steps) {
      if (!step || !Array.isArray(step.fields)) return 'Invalid fields';
      for (const field of step.fields) {
        if (!field || typeof field !== 'object') return 'Invalid field';
        if (field.validation?.pattern && !safePattern(field.validation.pattern)) return 'Unsafe validation pattern';
      }
    }
  }
  return null;
}
