import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: mocks }) }));
vi.mock('@/lib/supabase/env', () => ({ getSupabaseUrl: () => 'https://example.supabase.co', getSupabaseAnonKey: () => 'fake-anon' }));
import { proxy } from '@/proxy';

beforeEach(() => { mocks.getUser.mockReset().mockResolvedValue({ data: { user: null } }); });
describe('GHL proxy admission', () => {
  it('lets only the exact provider POST reach signature validation without a session', async () => {
    const response = await proxy(new NextRequest('https://widgets.example/api/integrations/ghl/webhooks', { method: 'POST' }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('keeps all other integration paths and methods behind admin authentication', async () => {
    for (const [path, method] of [['webhooks', 'GET'], ['webhooks/extra', 'POST'], ['connect', 'GET'], ['status', 'POST']]) {
      const response = await proxy(new NextRequest(`https://widgets.example/api/integrations/ghl/${path}`, { method }));
      expect(response.status).toBe(401);
    }
  });
});
