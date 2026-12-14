import type { FormConfig } from './form-config';

export const CONTACT_FIELDS = ['email', 'phone', 'name', 'firstName', 'lastName'] as const;
export type ContactField = typeof CONTACT_FIELDS[number];
export type ContactMapping = Partial<Record<ContactField, string>>;

export function mappingError(config: FormConfig): string | null {
  const mapping = config.ghlFieldMapping;
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return 'Choose the GHL contact fields.';
  const fields = config.steps.flatMap(step => step.fields);
  for (const [target, id] of Object.entries(mapping)) {
    if (!CONTACT_FIELDS.includes(target as ContactField) || typeof id !== 'string') return 'Invalid GHL field mapping.';
    const field = fields.find(f => f.id === id);
    if (!field || !['text','email','phone'].includes(field.type)) return 'A mapped GHL field no longer exists or has an unsupported type.';
    if ((target === 'email' || target === 'phone') && field.type !== target) return `Map ${target} to a ${target} field.`;
  }
  const identityRequired = config.steps.some(step => !step.visibilityRule && step.fields.some(field =>
    !field.visibilityRule && (field.validation?.required ?? field.required) &&
    ((field.type === 'email' && mapping.email === field.id) || (field.type === 'phone' && mapping.phone === field.id))));
  return identityRequired ? null : 'Map an always-visible, required email or phone field before publishing.';
}

export function contactAnswers(mapping: ContactMapping, answers: Record<string, unknown>) {
  const result: Partial<Record<ContactField, string>> = {};
  for (const target of CONTACT_FIELDS) {
    const value = answers[mapping[target] ?? ''];
    if (typeof value === 'string' && value.trim()) result[target] = value.trim();
  }
  return result;
}
