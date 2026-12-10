import { NextResponse } from 'next/server';
import { supabase } from './db';
import { requireAdmin } from './require-admin';
import { historyParameters } from './refresh-history';

const headers = { 'Cache-Control': 'private, no-store' };
export async function historyGET(request: Request, runId?: string) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  let params;
  try {
    params = historyParameters(new URL(request.url), runId);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid filters' },
      { status: 400, headers },
    );
  }
  const { data, error } = await supabase.rpc('review_refresh_history', params);
  if (error)
    return NextResponse.json(
      { error: 'Could not load refresh history. Please retry.' },
      { status: 503, headers },
    );
  if (!data)
    return NextResponse.json(
      { error: 'Refresh run not found' },
      { status: 404, headers },
    );
  return NextResponse.json(
    {
      ...data,
      meta: {
        ...data.meta,
        trigger_ready: Boolean(process.env.REVIEW_REFRESH_GITHUB_TOKEN),
      },
    },
    { headers },
  );
}

export async function triggerRefresh(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return NextResponse.json(
      { error: 'Invalid request origin' },
      { status: 403, headers },
    );
  const token = process.env.REVIEW_REFRESH_GITHUB_TOKEN;
  if (!token)
    return NextResponse.json(
      {
        error:
          'Immediate refresh is not configured. Ask an administrator to configure the GitHub Actions credential.',
      },
      { status: 503, headers },
    );
  const { data, error } = await supabase.rpc('review_refresh_request', {
    p_actor: auth.user.id,
  });
  if (error || !data)
    return NextResponse.json(
      { error: 'Could not create a refresh request. Please retry.' },
      { status: 503, headers },
    );
  if (data.limited)
    return NextResponse.json(
      {
        error:
          'A manual refresh was just requested. Please wait five minutes before starting another.',
      },
      { status: 429, headers },
    );
  if (!data.should_dispatch)
    return NextResponse.json(
      {
        run_id: data.run_id,
        message: 'A refresh is already queued or running.',
      },
      { status: 202, headers },
    );
  let failure: string | null = null;
  try {
    const response = await fetch(
      'https://api.github.com/repos/Built-by-Shah-LLC/custom-widgets/actions/workflows/refresh-reviews.yml/dispatches',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main', inputs: { mode: 'execute' } }),
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      },
    );
    if (!response.ok)
      failure =
        'GitHub could not start the worker. Check the Actions credential and retry.';
  } catch {
    failure =
      'GitHub did not confirm the start. The request is saved; check its status before retrying.';
  }
  const receipt = await supabase.rpc('review_refresh_dispatch_result', {
    p_run_id: data.run_id,
    p_token: data.dispatch_token,
    p_error: failure,
  });
  if (receipt.error && !failure)
    failure =
      'GitHub accepted the start, but its receipt could not be saved. Check this run before retrying.';
  return NextResponse.json(
    {
      run_id: data.run_id,
      message:
        failure ||
        'Worker requested. This page will update when GitHub starts it.',
      ...(failure ? { error: failure } : {}),
    },
    { status: failure ? 502 : 202, headers },
  );
}
