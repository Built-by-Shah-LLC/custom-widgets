import { pageWidgetTiming } from './page-widget-timing';
import { isValidWidgetIdString } from './widget-timing';

/** Queue a result; the shared collector sends one bounded page snapshot. */
export function sendWidgetLoadTiming(apiOrigin: string, widgetId: string, ok: boolean): void {
  try {
    if (typeof window === 'undefined' || !isValidWidgetIdString(widgetId)) return;
    const store = pageWidgetTiming(apiOrigin.replace(/\/$/, ''), widgetId);
    store.rendererArrived = true;
    const row = store.rows[widgetId];
    if (row && !store.sent) row.ok = ok;
  } catch { /* Diagnostics must never break the embed. */ }
}
