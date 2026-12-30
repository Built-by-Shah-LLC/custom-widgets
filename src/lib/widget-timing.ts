/**
 * Shared validation / scoring for widget load timing beacons.
 * Kept free of Supabase so unit tests stay offline.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_DURATION_MS = 60_000;

/** Bare hostname only — no scheme, path, port, query, or whitespace. */
export function parseTimingHost(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase();
  if (!host || host.length > 253) return null;
  // location.hostname never includes scheme/path/port; reject those shapes.
  if (/[/:?#\s]/.test(host)) return null;
  return host;
}

export function isValidWidgetId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** null, or a finite integer in 0..60000 inclusive. */
export function parseDurationMs(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  if (value < 0 || value > MAX_DURATION_MS) return undefined;
  return value;
}

export function parseOk(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Which script was slower. Null when either duration is missing
 * (e.g. legacy embeds without data.js).
 */
export function computeSlower(
  dataMs: number | null,
  rendererMs: number | null
): 'data' | 'renderer' | null {
  if (dataMs === null || rendererMs === null) return null;
  return dataMs >= rendererMs ? 'data' : 'renderer';
}

export function isValidWidgetIdString(id: string): boolean {
  return UUID_RE.test(id);
}

function hostnameOf(origin: string): string | null {
  try {
    return new URL(origin).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The posted host must be the browser's Origin or Referer. A body alone
 * cannot claim some other allowlisted site.
 */
export function timingHostMatchesCaller(
  host: string,
  callerOrigin: string | null
): boolean {
  if (!callerOrigin) return false;
  const callerHost = hostnameOf(callerOrigin);
  if (!callerHost) return false;
  return callerHost === host.replace(/^www\./, '').toLowerCase();
}


/** Returns only allowlisted database fields. Legacy payloads remain valid. */
export function parseTimingBatch(body: unknown): { host: string; rows: Record<string, unknown>[] } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const envelope = body as Record<string, unknown>;
  const host = parseTimingHost(envelope.host);
  if (!host) return null;
  const modern = envelope.version === 2;
  if (envelope.version !== undefined && !modern) return null;
  const widgets = modern ? envelope.widgets : [envelope];
  if (!Array.isArray(widgets) || widgets.length < 1 || widgets.length > 100) return null;
  if (modern && (
    !['unknown', 'slow-2g', '2g', '3g', '4g'].includes(String(envelope.connection)) ||
    !['small', 'medium', 'large'].includes(String(envelope.screenWidth)) ||
    (envelope.saveData !== null && typeof envelope.saveData !== 'boolean')
  )) return null;
  const rows: Record<string, unknown>[] = [];
  for (const input of widgets) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const item = input as Record<string, unknown>;
    const dataMs = parseDurationMs(item.dataMs);
    const rendererMs = parseDurationMs(item.rendererMs);
    if (!isValidWidgetId(item.widgetId) || dataMs === undefined || rendererMs === undefined || typeof item.ok !== 'boolean') return null;
    if (modern && (parseDurationMs(item.firstImageMs) === undefined || typeof item.rendererMissing !== 'boolean' ||
      !Number.isInteger(item.imageFailures) || Number(item.imageFailures) < 0 || Number(item.imageFailures) > 100)) return null;
    rows.push({ widget_id: item.widgetId, host, data_ms: dataMs, renderer_ms: rendererMs,
      ok: item.ok, slower: computeSlower(dataMs, rendererMs),
      ...(modern ? { connection_type: envelope.connection, screen_width: envelope.screenWidth,
        save_data: envelope.saveData, first_image_ms: item.firstImageMs,
        image_failures: item.imageFailures, renderer_missing: item.rendererMissing, telemetry_version: 2 } : {}),
    });
  }
  return { host, rows };
}
