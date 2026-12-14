import { configToDbRow, defaultWidgetConfig } from './widget-config';
import { beforeAfterToDbRow, defaultBeforeAfterConfig } from './before-after-config';
import { formToDbRow, defaultFormConfig } from './form-config';
export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const columns = {
  widgets: new Set(['name', 'business_id', ...Object.keys(configToDbRow(defaultWidgetConfig))]),
  before_after_widgets: new Set(['name', ...Object.keys(beforeAfterToDbRow(defaultBeforeAfterConfig))]),
  form_widgets: new Set(['name', ...Object.keys(formToDbRow(defaultFormConfig))]),
};
export function writableError(body: unknown, table: keyof typeof columns, create = false): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Expected an object';
  for (const [key, value] of Object.entries(body)) {
    if (create && table === 'widgets' && key === 'widget_type') {
      if (!['google_reviews', 'google_reviews_carousel'].includes(String(value))) return 'Invalid widget type';
    } else if (!columns[table].has(key)) return `Field is not writable: ${key}`;
    if (key === 'business_id' && !(table === 'form_widgets' && value === null) && (typeof value !== 'string' || !isUuid(value))) return 'Invalid business id';
    if (key === 'published' && typeof value !== 'boolean') return 'Invalid publication setting';
  }
  return null;
}
