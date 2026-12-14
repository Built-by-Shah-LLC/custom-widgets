import 'server-only';
import { supabase } from './db';
import { accessForLocation } from './ghl/service';
import { GhlError } from './ghl/config';
import { submissionFields, upsertFormContact } from './ghl/contacts';

interface Delivery { submission_id: string; location_id: string; payload: Record<string, unknown>; lease_id: string; attempts: number }

/** One durable, leased job. A failed acknowledgement leaves the lease recoverable. */
export async function deliverNextFormSubmission(submissionId?: string): Promise<boolean> {
  if (process.env.DISABLE_EXTERNAL_DELIVERIES === 'true') return false;
  const { data, error } = await supabase.rpc('form_claim_delivery', { p_submission: submissionId ?? null });
  if (error) throw new Error('Delivery queue unavailable');
  const job = data?.[0] as Delivery | undefined;
  if (!job) return false;
  let patch: Record<string, unknown>;
  try {
    const token = await accessForLocation(job.location_id);
    const customFields = job.payload.customFields as { id: string }[];
    const fields = await submissionFields(token, job.location_id);
    if (!customFields?.length || !fields.some(f => f.id === customFields[0].id)) throw new GhlError('invalid_contact_configuration');
    const contactId = await upsertFormContact(token, job.location_id, job.payload);
    patch = { status: 'delivered', contact_id: contactId, delivered_at: new Date().toISOString(), error_code: null };
  } catch (error) {
    // Codes only: provider errors and payloads may contain credentials or PII.
    const code = error instanceof GhlError ? error.code : 'delivery_failed';
    patch = { status: job.attempts >= 8 ? 'failed' : 'pending', error_code: code,
      next_attempt_at: new Date(Date.now() + Math.min(3600, 60 * 2 ** (job.attempts - 1)) * 1000).toISOString() };
  }
  const result = await supabase.from('form_ghl_deliveries').update({ ...patch, lease_id: null, lease_until: null })
    .eq('submission_id', job.submission_id).eq('lease_id', job.lease_id).eq('status', 'sending');
  if (result.error) throw new Error('Delivery acknowledgement unavailable');
  return true;
}
