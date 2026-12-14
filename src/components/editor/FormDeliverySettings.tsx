'use client';
import { useEffect, useState } from 'react';
import type { FormConfig } from '@/lib/form-config';
import { CONTACT_FIELDS } from '@/lib/form-ghl-mapping';
import type { GhlStatus } from '@/lib/ghl/public-status';
import { Card, Section } from './controls';

type Business = { id: string; name: string; ghl_location_id: string | null; ghl_submission_field_id: string | null };
const input = 'mt-1 block w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-2 text-sm focus:outline-2 focus:outline-[var(--color-accent)]';
const button = 'rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm disabled:opacity-50';
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Unable to load delivery settings');
  return result;
}

export function FormDeliverySettings({ config, update }: {
  config: FormConfig;
  update: <K extends keyof FormConfig>(key: K, value: FormConfig[K]) => void;
}) {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [status, setStatus] = useState<GhlStatus | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([json('/api/form-delivery/settings'), json('/api/integrations/ghl/status')])
      .then(([settings, ghl]) => { if (active) { setBusinesses(settings.businesses); setStatus(ghl); } })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const business = businesses.find(b => b.id === config.businessId);
  const fields = config.steps.flatMap(s => s.fields).filter(f => ['text','email','phone'].includes(f.type));
  return <Section title="GHL delivery"><Card>
    <p className="text-sm">Every accepted submission is saved in Supabase. GHL receives the mapped contact details and all answers in the business’s submission custom field. That field holds the latest submission; Supabase retains the history.</p>
    {error && <p role="alert">{error}</p>}
    <label className="block text-sm">Business<select className={input} value={config.businessId} onChange={e => update('businessId', e.target.value)}>
      <option value="">Choose a business</option>{businesses.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select></label>
    {status && status.state !== 'connected' && <p className="text-sm">GHL connection pending. <a className="underline text-[var(--color-accent-dark)]" href="/settings">Connect GHL in Settings</a> before publishing.</p>}
    {business && <BusinessDestination key={business.id} business={business} locations={status?.locations.filter(l => l.status === 'installed') ?? []} onSaved={next => setBusinesses(list => list.map(b => b.id === next.id ? next : b))} />}
    {CONTACT_FIELDS.map(target => <label key={target} className="block text-sm">GHL {target}<select className={input} value={config.ghlFieldMapping[target] ?? ''} onChange={e => {
      const next = { ...config.ghlFieldMapping }; if (e.target.value) next[target] = e.target.value; else delete next[target]; update('ghlFieldMapping', next);
    }}><option value="">Not mapped</option>{fields.filter(f => !['email','phone'].includes(target) || f.type === target).map(f => <option key={f.id} value={f.id}>{f.label || f.id}</option>)}</select></label>)}
    <p className="text-xs">Map at least one always-visible, required email or phone field. Use international phone numbers. Existing GHL tags and communication preferences are preserved.</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={config.published} onChange={e => update('published', e.target.checked)} className="accent-[var(--color-accent)]" />Publish this form</label>
    <p className="text-xs">Save the form to apply its business, field mappings and publication setting. Publishing checks GHL authorization and the destination custom field.</p>
  </Card></Section>;
}

function BusinessDestination({ business, locations, onSaved }: { business: Business; locations: GhlStatus['locations']; onSaved: (business: Business) => void }) {
  const [location, setLocation] = useState(business.ghl_location_id ?? '');
  const [field, setField] = useState(business.ghl_submission_field_id ?? '');
  const [fields, setFields] = useState<{ id: string; name: string }[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!location) return;
    let active = true;
    json(`/api/form-delivery/settings?location=${encodeURIComponent(location)}`).then(data => { if (active) setFields(data.fields); })
      .catch(e => { if (active) setMessage(e.message); });
    return () => { active = false; };
  }, [location]);
  async function save() {
    setBusy(true); setMessage('');
    try {
      await json('/api/form-delivery/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessId: business.id, locationId: location, summaryFieldId: field }) });
      onSaved({ ...business, ghl_location_id: location, ghl_submission_field_id: field }); setMessage('Business destination saved. Existing queued submissions keep their original destination.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to save destination'); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3 rounded-lg border border-[var(--color-border)] p-3">
    <p className="text-sm font-medium">Destination shared by this business’s forms</p>
    <label className="block text-sm">GHL sub-account<select className={input} value={location} onChange={e => { setLocation(e.target.value); setField(''); setFields([]); setMessage(''); }}>
      <option value="">Choose an installed sub-account</option>
      {location && !locations.some(l => l.id === location) && <option value={location}>{location} (not currently authorized)</option>}
      {locations.map(l => <option key={l.id} value={l.id}>{l.name} — {l.id}</option>)}
    </select></label>
    <label className="block text-sm">Full submission custom field<select className={input} value={field} onChange={e => setField(e.target.value)}>
      <option value="">Choose a contact large-text field</option>
      {field && !fields.some(f => f.id === field) && <option value={field}>{field} (not verified)</option>}
      {fields.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
    </select></label>
    <p className="text-xs">Create a dedicated contact large-text custom field in GHL for the complete submission, then select it here.</p>
    <button type="button" className={button} disabled={busy || !location || !field} onClick={save}>{busy ? 'Saving…' : 'Save business destination'}</button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </div>;
}

type Submission = { id: string; created_at: string; summary: { label: string; value: string }[]; form_ghl_deliveries: { status: string; attempts: number; error_code: string | null; contact_id: string | null; location_id: string } | null };
export function FormSubmissionHistory({ widgetId }: { widgetId: string }) {
  const [rows, setRows] = useState<Submission[]>([]);
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(next = page) {
    setBusy(true); setMessage('');
    try { const data = await json(`/api/form-delivery/submissions?form=${widgetId}&page=${next}`); setRows(data.submissions); setPage(next); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to load submissions'); }
    finally { setBusy(false); }
  }
  async function retry(id: string) {
    setBusy(true);
    try { await json('/api/form-delivery/submissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); await load(); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Retry failed'); }
    finally { setBusy(false); }
  }
  return <Section title="Saved submissions"><Card>
    <button className={button} type="button" disabled={busy} onClick={() => load(0)}>{busy ? 'Loading…' : 'Refresh submissions'}</button>
    {message && <p role="alert">{message}</p>}
    {rows.map(row => <details key={row.id} className="rounded border border-[var(--color-border)] p-3 text-sm">
      <summary>{new Date(row.created_at).toLocaleString()} — {row.form_ghl_deliveries?.status ?? 'Stored'}</summary>
      <div className="mt-2 space-y-2 break-words">
        <p>Submission: {row.id}</p><p>GHL sub-account: {row.form_ghl_deliveries?.location_id}</p>
        <p>Contact: {row.form_ghl_deliveries?.contact_id ?? 'Awaiting delivery'} · Attempts: {row.form_ghl_deliveries?.attempts ?? 0}</p>
        {row.form_ghl_deliveries?.error_code && <p>Delivery issue: {row.form_ghl_deliveries.error_code}</p>}
        {row.summary?.map((answer, index) => <p key={index}><strong>{answer.label}:</strong> {answer.value}</p>)}
        {row.form_ghl_deliveries?.status === 'failed' && <button type="button" className={button} disabled={busy} onClick={() => retry(row.id)}>Retry delivery</button>}
      </div>
    </details>)}
    <div className="flex gap-2"><button type="button" className={button} disabled={busy || page === 0} onClick={() => load(page - 1)}>Previous</button><button type="button" className={button} disabled={busy || rows.length < 25} onClick={() => load(page + 1)}>Next</button></div>
  </Card></Section>;
}
