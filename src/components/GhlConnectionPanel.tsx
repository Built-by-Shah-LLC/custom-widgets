'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Card, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { GHL_MESSAGES, type GhlStatus } from '@/lib/ghl/public-status';

const labels: Record<GhlStatus['state'], string> = {
  not_configured: 'Setup pending', not_connected: 'Not connected', connected: 'Connected',
  refreshing: 'Updating connection', reconnect_required: 'Reconnect required', revoked: 'Access removed', unavailable: 'Unavailable',
};

async function readStatus(): Promise<GhlStatus> {
  try {
    const response = await fetch('/api/integrations/ghl/status', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const value = await response.json();
    if (!value || !Object.hasOwn(labels, value.state) || !Array.isArray(value.locations)) throw new Error();
    return value;
  } catch { return { state: 'unavailable', locations: [] }; }
}

export function GhlConnectionPanel() {
  const [status, setStatus] = useState<GhlStatus | null>(null);
  const [busy, setBusy] = useState<'connect' | 'sync' | null>(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  const load = async () => { setStatus(await readStatus()); };

  useEffect(() => {
    let cancelled = false;
    const url = new URL(window.location.href);
    const result = url.searchParams.get('ghl');
    if (result) {
      url.searchParams.delete('ghl');
      window.history.replaceState(window.history.state, '', url.toString());
    }
    void readStatus().then(value => {
      if (cancelled) return;
      setStatus(value);
      if (result) {
        setMessage(Object.hasOwn(GHL_MESSAGES, result) ? GHL_MESSAGES[result] : GHL_MESSAGES.failed);
        setFailed(result !== 'connected');
      }
    });
    return () => { cancelled = true; };
  }, []);

  async function act(action: 'connect' | 'sync') {
    if (active.current) return;
    active.current = true; setBusy(action); setMessage(''); setFailed(false);
    try {
      const response = await fetch(`/api/integrations/ghl/${action}`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || GHL_MESSAGES.failed);
      if (action === 'connect') {
        const url = new URL(data.url);
        if (url.origin !== 'https://marketplace.gohighlevel.com') throw new Error(GHL_MESSAGES.failed);
        window.location.assign(url.toString());
      } else { setMessage('Authorized accounts updated.'); await load(); }
    } catch (error) {
      setFailed(true); setMessage(error instanceof Error ? error.message : GHL_MESSAGES.failed);
      await load();
    } finally { active.current = false; setBusy(null); }
  }

  const canConnect = status && ['not_connected', 'connected', 'reconnect_required', 'revoked'].includes(status.state);
  const canSync = status?.state === 'connected';
  const installed = status?.locations.filter(location => location.status === 'installed').length ?? 0;

  return (
    <Card id="ghl" className="mb-8" aria-label="GoHighLevel connection">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>GoHighLevel</CardTitle>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${status?.state === 'connected' ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-700'}`}>
            {status ? labels[status.state] : 'Checking connection…'}
          </span>
        </div>
        <CardDescription>Connect Built by Shah to manage access to your body shops from one place.</CardDescription>
      </CardHeader>

      {status?.state === 'not_configured' && <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Your administrator is preparing the GHL app connection. You can connect here once setup is complete.</p>}
      {status?.state === 'unavailable' && <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Connection status could not be loaded. Try again or contact your platform administrator.</p>}
      {(status?.state === 'reconnect_required' || status?.state === 'revoked') && <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Reconnect with your Built by Shah agency administrator login to restore access.</p>}
      {status?.companyId && <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-[var(--color-text-secondary)]">Agency ID</dt><dd className="break-all font-medium">{status.companyId}</dd></div>
        <div><dt className="text-[var(--color-text-secondary)]">Authorized accounts</dt><dd className="font-medium">{installed}</dd></div>
      </dl>}
      {status?.needsSync && status.state === 'connected' && <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Refresh accounts to confirm the latest installation permissions.</p>}

      <div className="flex flex-wrap gap-3">
        <Button className="bg-[var(--color-accent-dark)] hover:bg-[var(--color-accent-dark)]" disabled={!canConnect || busy !== null} isLoading={busy === 'connect'} onClick={() => void act('connect')}>
          {status?.companyId ? 'Reconnect GHL' : 'Connect GHL'}
        </Button>
        {status?.companyId && <Button variant="outline" disabled={!canSync || busy !== null} isLoading={busy === 'sync'} onClick={() => void act('sync')}>Refresh accounts</Button>}
        {(status?.state === 'unavailable' || status?.state === 'refreshing') && <Button variant="outline" onClick={() => void load()}>Check again</Button>}
      </div>
      {message && <p role={failed ? 'alert' : 'status'} className={`mt-4 text-sm ${failed ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-secondary)]'}`}>{message}</p>}

      {!!status?.locations.length && <ul className="mt-5 max-h-72 divide-y divide-[var(--color-border-light)] overflow-auto" aria-label="GHL sub-accounts">
        {status.locations.map(location => <li key={location.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0"><p className="break-words text-sm font-medium">{location.name}</p><p className="break-all text-xs text-[var(--color-text-secondary)]">{location.id}</p></div>
          <span className="text-xs text-[var(--color-text-secondary)]">{location.status === 'installed' ? 'Authorized' : location.status === 'pending' ? 'Pending verification' : 'Access removed'}</span>
        </li>)}
      </ul>}
      <p className="mt-4 text-xs text-[var(--color-text-secondary)]">Connecting authorizes account access. Form delivery and historical imports will be enabled separately.</p>
    </Card>
  );
}
