'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  History,
  RefreshCw,
  ArrowLeft,
  Search,
  ExternalLink,
} from 'lucide-react';
import {
  type HistoryPage,
  type RefreshRun,
  type RefreshJob,
  outcomeLabel,
  reasonLabel,
} from '@/lib/refresh-history';

const field =
  'ui-focus-ring min-h-10 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 text-sm text-[var(--color-text-primary)]';
const buttonBase =
  'ui-focus-ring inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50';
const button = `${buttonBase} border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]`;
const primaryButton = `${buttonBase} border-transparent bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-hover)]`;
const outlineFocus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-dark)]';
const link =
  `${outlineFocus} text-[var(--color-accent-dark)] hover:text-[var(--color-accent-hover)] underline`;
export function RefreshDate({ value }: { value: string | null | undefined }) {
  if (!value) return <span>—</span>;
  return (
    <time dateTime={value} title={new Date(value).toISOString()}>
      {new Date(value).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })}
    </time>
  );
}
function Status({ value }: { value: string }) {
  const color = ['complete', 'completed'].includes(value)
    ? 'bg-[var(--color-accent-light)] text-[var(--color-accent-dark)]'
    : ['partial', 'warnings', 'completed_with_errors', 'paused'].includes(value)
      ? 'bg-amber-50 text-amber-800'
      : value === 'failed'
        ? 'bg-red-50 text-red-800'
        : 'bg-[var(--color-accent-light)] text-[var(--color-accent-dark)]';
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${color}`}
    >
      {outcomeLabel(value)}
    </span>
  );
}
export function ReviewRefreshHistory({ runId }: { runId?: string }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams({
    q: query,
    status,
    ...(!runId ? { source, from, to } : {}),
  });
  const endpoint = `/api/v1/review-refreshes${runId ? `/${runId}` : ''}?${params}`;
  const statuses = runId
    ? ['complete', 'warnings', 'partial', 'failed', 'pending']
    : ['queued', 'running', 'paused', 'completed', 'completed_with_errors'];
  return (
    <section className="mx-auto w-full max-w-7xl p-4 sm:p-8">
      {runId && (
        <Link
          className={`mb-5 inline-flex items-center gap-2 text-sm ${link}`}
          href="/review-refreshes"
        >
          <ArrowLeft size={16} />
          All refreshes
        </Link>
      )}
      <div className="mb-6 flex items-start gap-3">
        <div className="rounded-xl bg-[var(--color-accent-light)] p-3 text-[var(--color-accent-dark)]">
          <History size={24} />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {runId ? 'Refresh details' : 'Review refreshes'}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
            {runId
              ? 'Business results for this refresh cycle.'
              : 'Latest 500 reviews per business · automatic refresh every ten days.'}
          </p>
        </div>
      </div>
      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4">
        <label className="min-w-0 flex-1 basis-60 text-xs font-medium">
          Search {runId ? 'businesses' : 'business or run ID'}
          <span className="relative mt-1 block">
            <Search
              className="absolute left-3 top-3 text-[var(--color-text-muted)]"
              size={16}
            />
            <input
              className={`${field} w-full`}
              style={{ paddingLeft: 36 }}
              type="search"
              maxLength={120}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                runId ? 'Business name…' : 'Business name or run ID…'
              }
            />
          </span>
        </label>
        <label className="text-xs font-medium">
          Status
          <select
            className={`${field} mt-1 block max-w-full`}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {outcomeLabel(s)}
              </option>
            ))}
          </select>
        </label>
        {!runId && (
          <>
            <label className="text-xs font-medium">
              Source
              <select
                className={`${field} mt-1 block`}
                value={source}
                onChange={(e) => setSource(e.target.value)}
              >
                <option value="">All sources</option>
                <option value="scheduled">Scheduled cycle</option>
                <option value="manual">Manual cycle</option>
              </select>
            </label>
            <label className="text-xs font-medium">
              From (UTC)
              <input
                className={`${field} mt-1 block`}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="text-xs font-medium">
              Through (UTC)
              <input
                className={`${field} mt-1 block`}
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </>
        )}
        {(search || status || source || from || to) && (
          <button
            className={button}
            onClick={() => {
              setSearch('');
              setQuery('');
              setStatus('');
              setSource('');
              setFrom('');
              setTo('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <HistoryResults
        key={endpoint}
        endpoint={endpoint}
        detail={Boolean(runId)}
      />
    </section>
  );
}

function HistoryResults({
  endpoint,
  detail,
}: {
  endpoint: string;
  detail: boolean;
}) {
  const [data, setData] = useState<HistoryPage<RefreshRun | RefreshJob> | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [triggering, setTriggering] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const [requestedRun, setRequestedRun] = useState<string | null>(null);
  const state = useRef(data);
  useEffect(() => {
    state.current = data;
  }, [data]);
  const busy = useRef(false);
  const lastReset = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const load = useCallback(
    async (reset = false) => {
      if (busy.current) return;
      lastReset.current = reset;
      busy.current = true;
      setLoading(true);
      setError('');
      const abort = new AbortController();
      controller.current = abort;
      const cursor = reset ? null : state.current?.next_cursor;
      try {
        const response = await fetch(
          endpoint +
            (cursor
              ? `&cursor=${encodeURIComponent(JSON.stringify(cursor))}`
              : ''),
          { signal: abort.signal, cache: 'no-store' },
        );
        const result = await response.json();
        if (!response.ok)
          throw new Error(result.error || 'Could not load refresh history');
        if (abort.signal.aborted) return;
        setData((old) => ({
          ...result,
          items: reset
            ? result.items
            : [
                ...(old?.items || []),
                ...result.items.filter(
                  (item: RefreshRun | RefreshJob) =>
                    !old?.items.some((row) => row.id === item.id),
                ),
              ],
        }));
      } catch (e) {
        if (!abort.signal.aborted)
          setError(
            e instanceof Error ? e.message : 'Could not load refresh history',
          );
      } finally {
        if (!abort.signal.aborted) {
          busy.current = false;
          setLoading(false);
        }
      }
    },
    [endpoint],
  );
  useEffect(() => {
    busy.current = false;
    void load(true);
    return () => controller.current?.abort();
  }, [load]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !data?.next_cursor || loading || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void load();
      },
      { rootMargin: '150px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [data?.next_cursor, loading, error, load]);
  // Do not reset a long scrolled list underneath the reader. They can explicitly
  // refresh it; short active lists update every 15 seconds while visible.
  useEffect(() => {
    const timer = setInterval(() => {
      const current = state.current;
      if (
        document.visibilityState === 'visible' &&
        current &&
        current.items.length <= 25 &&
        ['queued', 'running', 'paused'].includes(
          current.meta.run?.status || current.meta.active?.status || '',
        )
      )
        void load(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [load]);
  async function trigger() {
    if (triggering) return;
    setTriggering(true);
    setConfirming(false);
    setNotice('');
    try {
      const response = await fetch('/api/v1/review-refreshes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const result = await response.json();
      setRequestedRun(result.run_id || null);
      if (!response.ok)
        throw new Error(result.error || 'Could not start the worker');
      setNotice(result.message);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not start the worker');
    } finally {
      setTriggering(false);
      void load(true);
    }
  }
  const run = data?.meta.run;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[var(--color-text-secondary)]">
          {detail ? (
            'Times shown in your local timezone.'
          ) : (
            <>
              Next automatic cycle due:{' '}
              <RefreshDate value={data?.meta.next_cycle_at} />
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className={button}
            onClick={() => void load(true)}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            Refresh status
          </button>
          {!detail && (
            <button
              className={primaryButton}
              disabled={triggering || !data?.meta.trigger_ready}
              onClick={() => setConfirming(true)}
            >
              {triggering
                ? 'Requesting worker…'
                : data?.meta.active
                  ? 'Resume active refresh'
                  : 'Refresh all businesses'}
            </button>
          )}
        </div>
      </div>
      {!detail && data && !data.meta.trigger_ready && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Manual start is not configured. An administrator must add the GitHub
          Actions credential in production. Automatic scheduling is unchanged.
        </p>
      )}
      {!detail && data?.meta.active && (
        <p className="mb-4 rounded-lg bg-[var(--color-accent-light)] p-3 text-sm text-[var(--color-accent-dark)]">
          An active cycle already exists.{' '}
          <a
            className={link}
            href={`/review-refreshes/${data.meta.active.id}`}
          >
            View its progress
          </a>
          . Requests resume this cycle.
        </p>
      )}
      {confirming && (
        <div
          className="mb-4 rounded-xl border border-[var(--color-accent)] bg-[var(--color-accent-light)] p-4 text-[var(--color-accent-dark)]"
          role="region"
          aria-label="Confirm refresh"
        >
          <p className="font-semibold">
            {data?.meta.active
              ? 'Resume the active cycle?'
              : 'Refresh every business now?'}
          </p>
          <p className="my-2 text-sm">
            This uses scraper credits and fetches up to 500 latest reviews per
            business. Existing credit limits apply. A new cycle resets the next
            automatic due date to ten days from now. GitHub runner availability
            can delay startup.
          </p>
          <div className="flex gap-2">
            <button
              className={button}
              onClick={() => void trigger()}
              disabled={triggering}
            >
              Start refresh
            </button>
            <button className={button} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p
          className="mb-4 rounded-lg border border-[var(--color-border)] p-3 text-sm"
          role="status"
        >
          {notice}{' '}
          {requestedRun && (
            <a className={link} href={`/review-refreshes/${requestedRun}`}>
              View run
            </a>
          )}
        </p>
      )}
      {run && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Status value={run.status} />
            <span className="break-all text-xs text-[var(--color-text-muted)]">
              {run.id}
            </span>
          </div>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ['Businesses', run.businesses],
              ['Completed', run.successful + run.warnings],
              ['Reviews fetched', run.fetched],
              ['Credits used', run.credits],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4"
              >
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {label}
                </p>
                <p className="mt-1 text-2xl font-semibold">
                  {Number(value).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
          <p className="mb-3 text-sm">
            {run.successful} completed without image warnings · {run.warnings}{' '}
            with image warnings · {run.partial} partial · {run.failed} failed ·{' '}
            {run.pending} pending
          </p>
          <p className="mb-4 text-xs text-[var(--color-text-secondary)]">
            Requested: <RefreshDate value={run.started_at} /> · Worker started:{' '}
            <RefreshDate value={run.worker_started_at} /> · Finished:{' '}
            <RefreshDate value={run.finished_at} /> · Last activity:{' '}
            <RefreshDate value={run.heartbeat_at} />
          </p>
          {(run.pause_reason || run.dispatch_error) && (
            <p
              className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
              role="status"
            >
              {run.pause_reason || run.dispatch_error}
            </p>
          )}
        </>
      )}
      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
          <button
            className={button}
            onClick={() => void load(lastReset.current)}
            disabled={loading}
          >
            Retry
          </button>
        </div>
      )}
      <div
        className={`${outlineFocus} table-scroll-container overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)]`}
        role="region"
        aria-label={detail ? 'Business results' : 'Refresh history'}
        tabIndex={0}
      >
        <table className="w-full min-w-[850px] text-left text-sm">
          <caption className="sr-only">
            {detail
              ? 'Per-business review refresh results'
              : 'Review refresh cycles'}
          </caption>
          <thead className="bg-[var(--color-bg-secondary)] text-xs text-[var(--color-text-secondary)]">
            <tr>
              {(detail
                ? [
                    'Business',
                    'Result',
                    'Reviews / target',
                    'Image failures',
                    'Started',
                    'Finished',
                    'Details',
                  ]
                : [
                    'Started',
                    'Result',
                    'Source',
                    'Businesses',
                    'Reviews',
                    'Credits',
                    'Finished',
                  ]
              ).map((h) => (
                <th scope="col" key={h} className="px-4 py-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {data?.items.map((item) =>
              detail ? (
                <JobRow key={item.id} job={item as RefreshJob} />
              ) : (
                <RunRow key={item.id} run={item as RefreshRun} />
              ),
            )}
          </tbody>
        </table>
        {!loading && data?.items.length === 0 && (
          <p className="p-10 text-center text-sm text-[var(--color-text-secondary)]">
            No {detail ? 'businesses' : 'refresh cycles'} match these filters.
          </p>
        )}
        {loading && (
          <p className="p-5 text-center text-sm" role="status">
            Loading {data ? 'more results' : 'refresh history'}…
          </p>
        )}
      </div>
      <div
        ref={sentinel}
        className="flex min-h-16 items-center justify-center"
        aria-live="polite"
      >
        {data?.next_cursor ? (
          <button
            className={button}
            disabled={loading}
            onClick={() => void load()}
          >
            Load more
          </button>
        ) : data && !loading ? (
          <p className="text-xs text-[var(--color-text-muted)]">
            All {data.items.length} matching {detail ? 'businesses' : 'cycles'}{' '}
            loaded
          </p>
        ) : null}
      </div>
      {detail && data && (
        <details className="mt-4 rounded-xl border border-[var(--color-border)] p-4">
          <summary className={`${outlineFocus} cursor-pointer text-sm font-medium`}>
            Worker executions ({data.meta.executions?.length || 0})
          </summary>
          <p className="mt-3 text-xs text-[var(--color-text-secondary)]">
            A cycle may span multiple executions. Execution history is available
            from this feature’s release onward; older cycles have no execution
            records.
          </p>
          <ul className="mt-3 space-y-3">
            {data.meta.executions?.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-3 text-sm">
                <Status value={e.status} />
                <span>{e.trigger}</span>
                <RefreshDate value={e.started_at} />
                <span>→</span>
                <RefreshDate value={e.finished_at} />
                {e.github_run_id && /^\d+$/.test(e.github_run_id) && (
                  <a
                    className={`inline-flex items-center gap-1 ${link}`}
                    target="_blank"
                    rel="noreferrer"
                    href={`https://github.com/Built-by-Shah-LLC/custom-widgets/actions/runs/${e.github_run_id}`}
                  >
                    GitHub <ExternalLink size={12} />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
function RunRow({ run }: { run: RefreshRun }) {
  return (
    <tr className="hover:bg-[var(--color-bg-hover)]">
      <td className="px-4 py-4">
        <a
          className={`font-medium underline-offset-4 ${link}`}
          href={`/review-refreshes/${run.id}`}
        >
          <RefreshDate value={run.started_at} />
        </a>
        <p className="mt-1 font-mono text-xs text-[var(--color-text-muted)]">
          {run.id.slice(0, 8)}
        </p>
      </td>
      <td className="px-4 py-4">
        <Status value={run.status} />
      </td>
      <td className="px-4 py-4 capitalize">{run.source}</td>
      <td className="px-4 py-4">
        {run.successful + run.warnings}/{run.businesses} completed
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
          {run.warnings} warnings · {run.partial} partial · {run.failed} failed
        </p>
      </td>
      <td className="px-4 py-4">{run.fetched.toLocaleString()}</td>
      <td className="px-4 py-4">{run.credits.toLocaleString()}</td>
      <td className="px-4 py-4">
        <RefreshDate value={run.finished_at} />
      </td>
    </tr>
  );
}
function JobRow({ job }: { job: RefreshJob }) {
  return (
    <tr className="align-top hover:bg-[var(--color-bg-hover)]">
      <th scope="row" className="max-w-64 px-4 py-4 font-medium">
        {job.business_name}
        <div className="mt-2 flex flex-col gap-1">
          {job.widgets.map((w) => (
            <a
              key={w.id}
              className={`text-xs font-normal ${link}`}
              href={`/widgets/${w.type === 'google_reviews_carousel' ? 'google-reviews-carousel' : 'google-reviews'}?id=${w.id}`}
            >
              {w.name}
            </a>
          ))}
        </div>
      </th>
      <td className="px-4 py-4">
        <Status value={job.outcome} />
      </td>
      <td className="px-4 py-4">
        {job.fetched} / {job.target ?? 'Unknown'}
      </td>
      <td className="px-4 py-4">{job.image_failures}</td>
      <td className="px-4 py-4">
        <RefreshDate value={job.started_at} />
      </td>
      <td className="px-4 py-4">
        <RefreshDate value={job.completed_at} />
      </td>
      <td className="max-w-64 px-4 py-4 text-xs text-[var(--color-text-secondary)]">
        {reasonLabel(job.error)}
      </td>
    </tr>
  );
}
