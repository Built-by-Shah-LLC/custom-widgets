import { describe, it, expect, vi, beforeEach } from 'vitest';
import { historyParameters } from './refresh-history';
const id = '519cbe8c-cbaf-49dd-b2f1-d796c7dfbde5';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), auth: vi.fn() }));
vi.mock('./db', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('./require-admin', () => ({ requireAdmin: mocks.auth }));
import { historyGET, triggerRefresh } from './refresh-history-server';
beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mocks.auth.mockResolvedValue({ user: { id }, error: null });
});
describe('history filter validation', () => {
  it('uses bounded server pagination and inclusive date selection', () => {
    expect(
      historyParameters(
        new URL('https://x/?q=Auto&from=2026-12-01&to=2026-12-10'),
      ),
    ).toMatchObject({
      p_search: 'Auto',
      p_from: '2026-12-01T00:00:00.000Z',
      p_to: '2026-12-11T00:00:00.000Z',
      p_limit: 25,
    });
  });
  it.each([
    'status=garbage',
    'source=evil',
    'from=2026-02-30',
    'from=2026-12-10&to=2026-12-01',
    'cursor=null',
    'cursor=%7B%22id%22%3A%22bad%22%7D',
  ])('rejects malformed filters: %s', (q) => {
    expect(() => historyParameters(new URL(`https://x/?${q}`))).toThrow();
  });
  it('round trips job cursors with punctuation and unicode', () => {
    const cursor = { id, name: 'A & B’s Collision' };
    const u = new URL('https://x/');
    u.searchParams.set('cursor', JSON.stringify(cursor));
    expect(historyParameters(u, id).p_cursor).toEqual(cursor);
  });
});
describe('admin history and immediate trigger', () => {
  const request = () =>
    new Request('https://widgets.example/api/v1/review-refreshes', {
      method: 'POST',
      headers: { origin: 'https://widgets.example' },
    });
  it('rejects unauthenticated reads and writes before touching the database', async () => {
    mocks.auth.mockResolvedValue({
      error: new Response(null, { status: 401 }),
    });
    expect((await historyGET(new Request('https://x/'))).status).toBe(401);
    expect((await triggerRefresh(request())).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('rejects foreign origin and absent configuration without creating a cycle', async () => {
    expect(
      (
        await triggerRefresh(
          new Request('https://widgets.example/', {
            method: 'POST',
            headers: { origin: 'https://evil.example' },
          }),
        )
      ).status,
    ).toBe(403);
    expect((await triggerRefresh(request())).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('dispatches only the fixed main workflow and records the receipt', async () => {
    vi.stubEnv('REVIEW_REFRESH_GITHUB_TOKEN', 'test-token');
    mocks.rpc
      .mockResolvedValueOnce({
        data: { run_id: id, dispatch_token: id, should_dispatch: true },
      })
      .mockResolvedValue({ error: null });
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetcher);
    const r = await triggerRefresh(request());
    expect(r.status).toBe(202);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.github.com/repos/Built-by-Shah-LLC/custom-widgets/actions/workflows/refresh-reviews.yml/dispatches',
    );
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      ref: 'main',
      inputs: { mode: 'execute' },
    });
    expect(mocks.rpc.mock.calls[1][1]).toEqual({
      p_run_id: id,
      p_token: id,
      p_error: null,
    });
    expect(JSON.stringify(await r.json())).not.toContain('test-token');
  });
  it('does not dispatch duplicate active requests', async () => {
    vi.stubEnv('REVIEW_REFRESH_GITHUB_TOKEN', 'test');
    mocks.rpc.mockResolvedValue({
      data: { run_id: id, should_dispatch: false },
    });
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect((await triggerRefresh(request())).status).toBe(202);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps an ambiguous failed dispatch visible without leaking provider output', async () => {
    vi.stubEnv('REVIEW_REFRESH_GITHUB_TOKEN', 'test');
    mocks.rpc
      .mockResolvedValueOnce({
        data: { run_id: id, dispatch_token: id, should_dispatch: true },
      })
      .mockResolvedValue({ error: null });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('secret upstream body', { status: 403 }),
        ),
    );
    const r = await triggerRefresh(request());
    expect(r.status).toBe(502);
    const body = await r.json();
    expect(body.run_id).toBe(id);
    expect(body.error).not.toContain('secret');
  });
  it('returns a missing run and database errors honestly', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ error: { message: 'internal' } });
    expect((await historyGET(new Request('https://x/'), id)).status).toBe(404);
    const r = await historyGET(new Request('https://x/'));
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain('internal');
  });
});
