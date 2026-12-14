import 'server-only';
import { GhlError } from './config';

async function request(path: string, token: string, body?: Record<string, unknown>) {
  let response: Response;
  try {
    response = await fetch(`https://services.leadconnectorhq.com${path}`, {
      method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, Version: 'v3', Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new GhlError('provider_unavailable'); }
  if (!response.ok) throw new GhlError(response.status === 429 ? 'rate_limited' :
    [401,403].includes(response.status) ? 'authorization_failed' :
    [400,404,422].includes(response.status) ? 'invalid_contact_configuration' : 'provider_unavailable');
  try { return await response.json(); } catch { throw new GhlError('invalid_provider_response'); }
}

export async function submissionFields(token: string, location: string): Promise<{ id: string; name: string }[]> {
  const result = await request(`/locations/${encodeURIComponent(location)}/customFields?model=contact`, token);
  if (!Array.isArray(result.customFields)) throw new GhlError('invalid_provider_response');
  return result.customFields.filter((f: { id?: unknown; name?: unknown; dataType?: unknown; model?: unknown }) =>
    typeof f.id === 'string' && typeof f.name === 'string' && f.dataType === 'LARGE_TEXT' && (!f.model || f.model === 'contact'));
}

export async function upsertFormContact(token: string, location: string, payload: Record<string, unknown>): Promise<string> {
  // Do not set tags/DND: upsert replaces those existing contact values.
  const result = await request('/contacts/upsert', token, { ...payload, locationId: location, createNewIfDuplicateAllowed: false });
  if (!result.contact || typeof result.contact.id !== 'string' || result.contact.locationId !== location) {
    throw new GhlError('invalid_provider_response');
  }
  return result.contact.id;
}
