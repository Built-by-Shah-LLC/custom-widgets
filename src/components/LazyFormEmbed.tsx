'use client';
import { useEffect, useRef, useState } from 'react';
import type { BootstrapData } from '@/lib/bootstrap';
import type { FormRenderer } from '@/embed/form-renderer';

const loads = new Map<string, Promise<FormRenderer>>();
function load(origin: string) {
  const url = new URL('/form-widget.js', origin || window.location.origin).href;
  if (!loads.has(url)) {
    const promise = new Promise<FormRenderer>((resolve, reject) => {
      const script = document.createElement('script');
      const timer = window.setTimeout(() => { script.remove(); reject(new Error('Form loading timed out')); }, 15000);
      script.src = url;
      script.onload = () => { clearTimeout(timer); script.remove(); if (window.__bbsFormRenderer) resolve(window.__bbsFormRenderer); else reject(new Error('Form renderer missing')); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('Form unavailable')); };
      document.head.appendChild(script);
    });
    loads.set(url, promise);
    void promise.catch(() => loads.delete(url));
  }
  return loads.get(url)!;
}
/** Load the form renderer only for forms; review embeds keep their small bundle. */
export function LazyFormEmbed(props: { widgetId: string; apiOrigin?: string; bootstrap?: BootstrapData }) {
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const { widgetId, apiOrigin, bootstrap } = props;
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void load(apiOrigin ?? '').then(mount => {
      if (!cancelled && target.current) cleanup = mount(target.current, { widgetId, apiOrigin, bootstrap });
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; cleanup?.(); };
  }, [widgetId, apiOrigin, bootstrap]);
  return <div><div ref={target} />{error && <p role="alert">Unable to load the form. Please reload this page.</p>}</div>;
}
