import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hasRouteAdminGuard } from './admin-route-policy';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), proxyAuth: vi.fn(), database: vi.fn(() => { throw new Error('Database accessed before authorization'); }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.proxyAuth }));
vi.mock('@/lib/db', () => ({ supabase: { from: mocks.database, rpc: mocks.database, storage: {} } }));
import { proxy } from '@/proxy';

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const actualRoutes = import.meta.glob('/src/app/api/**/route.ts');

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('FORM_WIDGETS_ENABLED', 'true'); });
afterEach(() => vi.unstubAllEnvs());

it('delegates every listed method to a handler that rejects anonymous and non-admin callers with one auth check', async () => {
  let checked = 0;
  for (const [file, load] of Object.entries(actualRoutes)) {
    const path = file.replace('/src/app', '').replace('/route.ts', '').replace(/\[[^\]]+\]/g, '00000000-0000-0000-0000-000000000001');
    const methods = ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'].filter(method => hasRouteAdminGuard(path, method));
    if (!methods.length) continue;
    const handlers = await load() as Record<string, Handler>;
    for (const method of methods) {
      expect(handlers[method], `${method} ${path} must exist`).toBeTypeOf('function');
      for (const [user, status] of [[null, 401], [{ app_metadata: {}, user_metadata: { role: 'admin' } }, 403]] as const) {
        mocks.getUser.mockReset().mockResolvedValue({ data: { user } });
        const request = new NextRequest(`https://widgets.example${path}?view=admin`, {
          method, headers: { 'x-admin': 'true', 'x-user-role': 'admin', 'x-middleware-subrequest': 'proxy' },
        });
        const admission = await proxy(request);
        expect(admission.headers.get('x-middleware-next')).toBe('1');
        expect(admission.headers.get('cache-control')).toBe('private, no-store');
        const response = await handlers[method](request, { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000001', placeId: 'place' }) });
        expect(response.status, `${method} ${path}`).toBe(status);
        expect(mocks.getUser).toHaveBeenCalledOnce();
        expect(mocks.proxyAuth).not.toHaveBeenCalled();
        expect(mocks.database).not.toHaveBeenCalled();
      }
      checked++;
    }
  }
  expect(checked).toBe(33);
});

it('does not delegate unknown paths or unsupported methods', () => {
  for (const [path, method] of [['/api/v1/unknown', 'GET'], ['/api/v1/widgets/id/extra', 'PATCH'], ['/api/integrations/ghl/status', 'POST'], ['/api/form-delivery/process', 'GET']]) {
    expect(hasRouteAdminGuard(path, method)).toBe(false);
  }
  expect(hasRouteAdminGuard('/api/integrations/ghl/status', 'HEAD')).toBe(true);
});
