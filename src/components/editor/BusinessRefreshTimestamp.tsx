'use client';
import { useEffect, useState } from 'react';
export function BusinessRefreshTimestamp({
  businessId,
  busy = false,
}: {
  businessId?: string;
  busy?: boolean;
}) {
  const [result, setResult] = useState<{
    id: string;
    at: string | null;
  } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!businessId || busy) return;
    const controller = new AbortController();
    fetch(`/api/v1/businesses/${businessId}/refresh-status`, {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult({ id: businessId, at: data.last_successful_at });
          setError(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [businessId, busy]);
  if (!businessId) return null;
  return (
    <p
      className="mt-2 text-xs text-[var(--color-text-secondary)]"
      aria-live="polite"
    >
      {error ? (
        'Refresh date unavailable'
      ) : result?.id !== businessId ? (
        'Loading refresh date…'
      ) : result.at ? (
        <>
          Last successful review refresh:{' '}
          <time dateTime={result.at} title={new Date(result.at).toISOString()}>
            {new Date(result.at).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </time>
        </>
      ) : (
        'No successful refresh recorded'
      )}
    </p>
  );
}
