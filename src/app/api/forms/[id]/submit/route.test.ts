import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

const calls = vi.hoisted(() => ({ db: vi.fn(), domains: vi.fn() }));
vi.mock('@/lib/db', () => ({ supabase: { from: calls.db } }));
vi.mock('@/lib/domain-utils', () => ({
  AllowedDomainsUnavailableError: class extends Error {},
  getAllowedDomains: calls.domains,
  getRequestOrigin: (request: Request) => request.headers.get('origin'),
  isOriginAllowed: (origin: string) => origin === 'https://client.example',
}));

import { OPTIONS, POST } from './route';

const id = 'f3612ca6-8f49-4f0b-a687-96575cca2973';
const url = `https://builtbyshahwidgets.com/api/forms/${id}/submit`;
afterEach(() => { delete process.env.FORM_WIDGETS_ENABLED; });

describe('public Form submission gate', () => {
  it('returns a no-store 404 without contacting policy or data services', async () => {
    delete process.env.FORM_WIDGETS_ENABLED;
    calls.db.mockClear();
    calls.domains.mockClear();
    for (const headers of [new Headers(), new Headers({ Origin: 'https://client.example' })]) {
      const response = await POST(new Request(url, { method: 'POST', headers, body: '{}' }), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect((await OPTIONS(new Request(url))).status).toBe(404);
    expect(calls.db).not.toHaveBeenCalled();
    expect(calls.domains).not.toHaveBeenCalled();
  });
});

it('fails closed without origin when enabled', async () => {
 process.env.FORM_WIDGETS_ENABLED='true';calls.domains.mockResolvedValue(['client.example']);calls.db.mockClear();
 const response=await POST(new Request(url,{method:'POST',body:'{}'}),{params:Promise.resolve({id})});
 expect(response.status).toBe(403);expect(calls.db).not.toHaveBeenCalled();
});
