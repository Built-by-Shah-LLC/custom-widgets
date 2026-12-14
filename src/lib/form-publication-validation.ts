import 'server-only';
import { formFromDbRow } from './form-config';
import { mappingError } from './form-ghl-mapping';
import { supabase } from './db';
import { accessForLocation } from './ghl/service';
import { submissionFields } from './ghl/contacts';

export async function formPublicationError(row: Record<string, unknown>): Promise<string | null> {
  if (row.published !== true) return null;
  const config = formFromDbRow(row);
  const error = mappingError(config);
  if (error) return error;
  if (!config.businessId) return 'Choose the business that owns this form.';
  const business = await supabase.from('businesses').select('ghl_location_id,ghl_submission_field_id').eq('id', config.businessId).maybeSingle();
  if (business.error || !business.data?.ghl_location_id || !business.data?.ghl_submission_field_id) return 'Configure the business GHL sub-account and submission custom field first.';
  const destination = business.data;
  try {
    const token = await accessForLocation(business.data.ghl_location_id);
    const fields = await submissionFields(token, business.data.ghl_location_id);
    if (!fields.some(f => f.id === destination.ghl_submission_field_id)) return 'The submission custom field must be a contact large-text field in this business’s GHL sub-account.';
  } catch { return 'Connect GHL and authorize this business’s sub-account before publishing.'; }
  return null;
}
