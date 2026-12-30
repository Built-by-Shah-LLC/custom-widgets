// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { pageWidgetTiming } from './page-widget-timing';
import { parseTimingBatch } from './widget-timing';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete window.__BBS_PAGE_TIMINGS__; });
it('serializes without dependencies and sends one bounded page beacon for nine widgets', () => {
  vi.useFakeTimers();
  const send = vi.fn(() => true);
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: send });
  Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] });
  const serialized = new Function('return (' + pageWidgetTiming.toString() + ')')();
  for (let i=0;i<9;i++) serialized('https://widgets.example', `00000000-0000-4000-8000-00000000000${i}`);
  vi.advanceTimersByTime(30000);
  window.dispatchEvent(new Event('pagehide'));
  expect(send).toHaveBeenCalledTimes(1);
  expect(Object.keys(window.__BBS_PAGE_TIMINGS__!['https://widgets.example'].rows)).toHaveLength(9);
});
const item = { widgetId:'00000000-0000-4000-8000-000000000001', dataMs:2, rendererMs:1, ok:true };
it('accepts old beacons and drops unapproved fields', () => {
  expect(parseTimingBatch({ ...item, host:'example.com', userAgent:'secret' })?.rows[0]).not.toHaveProperty('userAgent');
  expect(parseTimingBatch({ ...item, host:'https://example.com/private' })).toBeNull();
});
it('validates every batched item and rejects oversized batches', () => {
  const body = { version:2, host:'example.com', connection:'3g', saveData:false, screenWidth:'small', widgets:[{...item, firstImageMs:5, imageFailures:1, rendererMissing:false}] };
  expect(parseTimingBatch(body)?.rows).toHaveLength(1);
  expect(parseTimingBatch({...body, connection:'private arbitrary string'})).toBeNull();
  expect(parseTimingBatch({...body, widgets:Array(101).fill(body.widgets[0])})).toBeNull();
  expect(parseTimingBatch({...body, widgets:[{...body.widgets[0], firstImageMs:-1}]})).toBeNull();
});
