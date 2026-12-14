// Run after npm run build. Uses a local fake Auth service and no real credentials.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const counts = { user: 0, refresh: 0, unexpected: 0 };
const user = role => ({ id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated',
  role: 'authenticated', email: 'auth-test@example.invalid', app_metadata: { role },
  user_metadata: { role: 'admin' }, created_at: '2026-01-01T00:00:00Z' });
const jwt = role => [
  { alg: 'HS256', typ: 'JWT' },
  { sub: user(role).id, aud: 'authenticated', role: 'authenticated', app_metadata: { role }, exp: Math.floor(Date.now() / 1000) + 3600 },
].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).concat('test-signature').join('.');
const session = (role, expired = false) => ({ access_token: jwt(role), refresh_token: `refresh-${role}`,
  token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + (expired ? -120 : 3600), user: user(role) });
const auth = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url === '/auth/v1/user') {
    counts.user++;
    const payload = JSON.parse(Buffer.from(request.headers.authorization.split('.')[1], 'base64url'));
    response.end(JSON.stringify(user(payload.app_metadata.role)));
  } else if (request.url?.startsWith('/auth/v1/token?grant_type=refresh_token')) {
    counts.refresh++;
    let body = ''; for await (const chunk of request) body += chunk;
    const role = JSON.parse(body).refresh_token.replace('refresh-', '');
    response.end(JSON.stringify(session(role)));
  } else {
    counts.unexpected++; response.statusCode = 500; response.end('{}');
  }
});
auth.listen(0, '127.0.0.1'); await once(auth, 'listening');
const authUrl = `http://127.0.0.1:${auth.address().port}`;
// Reserve a free application port before starting Next.
const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
const base = `http://127.0.0.1:${port}`;
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, SUPABASE_URL: authUrl, NEXT_PUBLIC_SUPABASE_URL: authUrl,
    SUPABASE_SERVICE_ROLE_KEY: 'local-test-only', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-test-only',
    GHL_APP_ID: '', GHL_CLIENT_ID: '', GHL_CLIENT_SECRET: '', GHL_TOKEN_ENCRYPTION_KEY: '',
    FORM_WIDGETS_ENABLED: 'true', DISABLE_EXTERNAL_DELIVERIES: 'true' },
});
let log = ''; app.stdout.on('data', chunk => { log += chunk; }); app.stderr.on('data', chunk => { log += chunk; });
const cookie = (role, expired = false) => `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session(role, expired))).toString('base64url')}`;
const reset = () => { counts.user = 0; counts.refresh = 0; counts.unexpected = 0; };
const call = (path, cookieValue, method = 'GET') => fetch(`${base}${path}`, {
  method, redirect: 'manual', headers: { ...(cookieValue ? { cookie: cookieValue } : {}), 'x-admin': 'true', 'x-user-role': 'admin' },
});
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    if (app.exitCode !== null) throw new Error(`Next exited: ${log}`);
    try { await call('/api/integrations/ghl/status'); ready = true; break; } catch { await delay(500); }
  }
  assert.ok(ready, `Next failed to start: ${log}`);
  for (const [role, expected] of [[null, 401], ['user', 403], ['admin', 200]]) {
    reset();
    const response = await call('/api/integrations/ghl/status', role && cookie(role));
    assert.equal(response.status, expected, `status for ${role}`);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(counts, { user: role ? 1 : 0, refresh: 0, unexpected: 0 });
  }
  reset();
  const refreshed = await call('/api/integrations/ghl/status', cookie('admin', true));
  assert.equal(refreshed.status, 200);
  const renewed = refreshed.headers.getSetCookie().filter(value => value.startsWith('sb-127-auth-token'));
  assert.ok(renewed.length, 'handler refresh must reach response cookies');
  assert.deepEqual(counts, { user: 1, refresh: 1, unexpected: 0 });
  const nextCookies = renewed.map(value => value.split(';')[0]).join('; ');
  const next = await call('/api/integrations/ghl/status', nextCookies);
  assert.equal(next.status, 200);
  assert.deepEqual(counts, { user: 2, refresh: 1, unexpected: 0 });
  reset();
  const redirect = await call('/login', cookie('admin', true));
  assert.equal(redirect.status, 307);
  assert.equal(new URL(redirect.headers.get('location'), base).pathname, '/');
  assert.ok(redirect.headers.getSetCookie().some(value => value.startsWith('sb-127-auth-token')));
  assert.match(redirect.headers.get('cache-control'), /no-store/);
  assert.deepEqual(counts, { user: 1, refresh: 1, unexpected: 0 });
  reset();
  assert.equal((await call('/api/integrations/ghl/status', cookie('admin'), 'HEAD')).status, 200);
  assert.deepEqual(counts, { user: 1, refresh: 0, unexpected: 0 });
  assert.equal((await call('/settings')).status, 307);
  assert.equal((await call('/api/unknown')).status, 401);
  console.log('PASS: real Next proxy/handlers, anonymous/admin/role spoofing, one auth request, refreshed cookies, redirect cookies, HEAD and fallback guards. No database or provider calls.');
} finally {
  if (app.exitCode === null) { app.kill(); await once(app, 'exit'); }
  await new Promise(resolve => auth.close(resolve));
}
