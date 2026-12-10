export interface RefreshRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  heartbeat_at: string;
  source: 'manual' | 'scheduled';
  status: string;
  pause_reason: string | null;
  dispatch_error: string | null;
  worker_started_at: string | null;
  businesses: number;
  successful: number;
  warnings: number;
  partial: number;
  failed: number;
  pending: number;
  fetched: number;
  credits: number;
  image_failures: number;
}
export interface RefreshJob {
  id: string;
  business_name: string;
  status: string;
  outcome: string;
  target: number | null;
  fetched: number;
  credits: number;
  image_failures: number;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
  widgets: { id: string; name: string; type: string }[];
}
export interface RefreshExecution {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  github_run_id: string | null;
  github_attempt: number | null;
  trigger: string;
}
export interface HistoryPage<T> {
  items: T[];
  next_cursor: Record<string, string> | null;
  meta: {
    next_cycle_at?: string;
    active?: RefreshRun | null;
    run?: RefreshRun;
    executions?: RefreshExecution[];
    trigger_ready?: boolean;
  };
}
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function historyParameters(url: URL, runId?: string) {
  if (runId && !UUID.test(runId)) throw new Error('Invalid run');
  const q = url.searchParams;
  const status = q.get('status') || '';
  const allowed = runId
    ? ['', 'complete', 'warnings', 'partial', 'failed', 'pending']
    : ['', 'queued', 'running', 'paused', 'completed', 'completed_with_errors'];
  if (!allowed.includes(status)) throw new Error('Invalid status');
  const source = q.get('source') || '';
  if (!['', 'manual', 'scheduled'].includes(source))
    throw new Error('Invalid source');
  const search = (q.get('q') || '').trim();
  if (search.length > 120) throw new Error('Search is too long');
  const date = (key: string) => {
    const value = q.get(key);
    if (!value) return null;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      throw new Error('Invalid date');
    return new Date(
      Date.parse(value) + (key === 'to' ? 86400000 : 0),
    ).toISOString();
  };
  const from = date('from'),
    to = date('to');
  if (from && to && from >= to)
    throw new Error('Start date must precede end date');
  let cursor = null;
  if (q.get('cursor')) {
    if (q.get('cursor')!.length > 1200) throw new Error('Invalid cursor');
    try {
      cursor = JSON.parse(q.get('cursor')!);
    } catch {
      throw new Error('Invalid cursor');
    }
    if (
      !cursor ||
      typeof cursor.id !== 'string' ||
      !UUID.test(cursor.id) ||
      (runId
        ? typeof cursor.name !== 'string' || cursor.name.length > 500
        : typeof cursor.at !== 'string' ||
          !Number.isFinite(Date.parse(cursor.at)))
    )
      throw new Error('Invalid cursor');
  }
  return {
    p_run_id: runId || null,
    p_search: search,
    p_status: status,
    p_source: source,
    p_from: from,
    p_to: to,
    p_cursor: cursor,
    p_limit: 25,
  };
}
export function outcomeLabel(value: string) {
  return (
    (
      {
        complete: 'Completed',
        completed: 'Completed',
        warnings: 'Completed · image warnings',
        partial: 'Partial',
        failed: 'Failed',
        pending: 'Pending',
        queued: 'Queued',
        running: 'Running',
        paused: 'Paused',
        completed_with_errors: 'Completed with issues',
      } as Record<string, string>
    )[value] || value
  );
}
export function reasonLabel(reason: string | null) {
  if (!reason || reason === 'target_reached') return '—';
  return (
    (
      {
        missing_next_page_token:
          'Provider stopped pagination before the review target.',
        repeated_cursor: 'Provider repeated a page cursor.',
        no_new_reviews: 'Provider returned no additional reviews.',
      } as Record<string, string>
    )[reason] || reason.replaceAll('_', ' ')
  );
}
