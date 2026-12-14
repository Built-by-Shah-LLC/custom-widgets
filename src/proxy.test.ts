import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ user: null as null | { app_metadata: { role: string } }, refresh: false, getUser: vi.fn() }));
vi.mock('@/lib/supabase/env', () => ({ getSupabaseUrl: () => 'https://example.supabase.co', getSupabaseAnonKey: () => 'test' }));
vi.mock('@supabase/ssr', () => ({ createServerClient: (_url: string, _key: string, options: { cookies: { setAll: (cookies: object[], headers: object) => void } }) => ({
  auth: { getUser: async () => {
    mocks.getUser();
    if (mocks.refresh) options.cookies.setAll([{ name: 'session', value: 'refreshed', options: { httpOnly: true, path: '/' } }], { 'Cache-Control': 'private, no-store', Pragma: 'no-cache', Expires: '0' });
    return { data: { user: mocks.user } };
  } },
}) }));
import { proxy } from './proxy';
beforeEach(() => { mocks.user = null; mocks.refresh = false; mocks.getUser.mockClear(); vi.stubEnv('FORM_WIDGETS_ENABLED', 'false'); });
afterEach(() => vi.unstubAllEnvs());

it.each([['/login', 'admin', 307, '/'], ['/settings', 'user', 307, '/login'], ['/api/unknown', 'user', 403, null], ['/api/unknown', null, 401, null]])(
  'preserves refreshed cookies and cache headers for %s (%s)', async (path, role, status, location) => {
    mocks.user = role ? { app_metadata: { role } } : null; mocks.refresh = true;
    const response = await proxy(new NextRequest(`https://widgets.example${path}`));
    expect(response.status).toBe(status);
    expect(response.cookies.get('session')?.value).toBe('refreshed');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Pragma')).toBe('no-cache');
    if (location) expect(new URL(response.headers.get('location')!).pathname).toBe(location);
    expect(mocks.getUser).toHaveBeenCalledOnce();
  },
);
it('keeps the disabled form gate ahead of public admission and delegates admin reads', async () => {
  for (const [path, method] of [['/api/forms/id/submit', 'POST'], ['/api/v1/form-widgets/id', 'GET']]) {
    expect((await proxy(new NextRequest(`https://widgets.example${path}`, { method }))).status).toBe(404);
  }
  const response = await proxy(new NextRequest('https://widgets.example/api/v1/form-widgets/id?view=admin'));
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(mocks.getUser).not.toHaveBeenCalled();
});
