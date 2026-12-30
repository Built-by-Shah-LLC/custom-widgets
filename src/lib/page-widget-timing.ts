export interface PageWidgetResult {
  widgetId: string;
  ok: boolean;
  rendererMissing: boolean;
  firstImageMs: number | null;
  imageFailures: number;
}
interface Collector {
  rows: Record<string, PageWidgetResult>;
  sent: boolean;
  rendererArrived: boolean;
}
declare global {
  interface Window { __BBS_PAGE_TIMINGS__?: Record<string, Collector> }
}

/** Self contained: also serialized into data.js to survive renderer failure.
 * One observation window per document/API origin; late dynamic embeds after
 * the 30 second snapshot are deliberately not additional page views.
 */
export function pageWidgetTiming(origin: string, widgetId: string): Collector {
  const stores = window.__BBS_PAGE_TIMINGS__ || (window.__BBS_PAGE_TIMINGS__ = {});
  let store = stores[origin];
  if (!store) {
    store = stores[origin] = { rows: {}, sent: false, rendererArrived: false };
    const flush = () => {
      if (store.sent) return;
      store.sent = true;
      const duration = (needle: string) => {
        let result: number | null = null;
        for (const entry of performance.getEntriesByType('resource')) {
          if (entry.name.includes(needle)) {
            const ms = Math.round(entry.duration);
            if (ms >= 0 && ms <= 60000) result = ms;
          }
        }
        return result;
      };
      const connection = (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection;
      const payload = {
        version: 2, host: location.hostname,
        connection: ['slow-2g', '2g', '3g', '4g'].includes(connection?.effectiveType || '') ? connection?.effectiveType : 'unknown',
        saveData: typeof connection?.saveData === 'boolean' ? connection.saveData : null,
        screenWidth: innerWidth < 480 ? 'small' : innerWidth < 1024 ? 'medium' : 'large',
        widgets: Object.values(store.rows).map(row => ({
          ...row,
          rendererMissing: !store.rendererArrived,
          dataMs: duration('/api/embeds/widget/' + row.widgetId + '/data.js'),
          rendererMs: duration('/widget.js'),
        })),
      };
      const body = JSON.stringify(payload);
      const url = origin + '/api/v1/widget-timing';
      try {
        if (navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain' }))) return;
        void fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, keepalive: true }).catch(() => {});
      } catch { /* Diagnostics must not affect rendering. */ }
    };
    setTimeout(flush, 30000);
    window.addEventListener('pagehide', flush, { once: true });
  }
  if (!store.sent && !store.rows[widgetId] && Object.keys(store.rows).length < 100) {
    store.rows[widgetId] = { widgetId, ok: false, rendererMissing: true, firstImageMs: null, imageFailures: 0 };
  }
  return store;
}
