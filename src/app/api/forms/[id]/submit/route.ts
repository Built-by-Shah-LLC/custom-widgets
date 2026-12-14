import { deliverWebhook } from '@/lib/webhook-safety';
import { after, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { supabase } from '@/lib/db';
import {
  AllowedDomainsUnavailableError,
  getAllowedDomains,
  getRequestOrigin,
  isOriginAllowed,
} from '@/lib/domain-utils';
import { NO_STORE_HEADERS } from '@/lib/cache-headers';
import * as formConfig from '@/lib/form-config';
import { clientIp, createRateLimiter } from '@/lib/rate-limit';
import { formWidgetsEnabled } from '@/lib/form-widgets-enabled';
import { mappingError, contactAnswers } from '@/lib/form-ghl-mapping';
import { deliverNextFormSubmission } from '@/lib/form-ghl-delivery';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Strict UUID so an invalid id is rejected before hitting the DB.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Per-instance protection blunts casual abuse; Vercel WAF remains the
// cross-instance safeguard.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const rateLimited = createRateLimiter({
  windowMs: RATE_WINDOW_MS,
  maxHits: RATE_MAX,
});

function corsHeaders(request: Request, allowed: boolean): Record<string, string> {
  const origin = getRequestOrigin(request);
  if (!allowed) {
    return {
      ...NO_STORE_HEADERS,
      'Content-Type': 'application/json',
      'Vary': 'Origin, Referer',
    };
  }
  return {
    ...NO_STORE_HEADERS,
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin, Referer',
  };
}

function clampString(value: unknown, max: number): string {
  return String(value ?? '')
    .slice(0, max)
    .trim();
}

/**
 * Public form-submission intake for the embed widget. Origin-checked against
 * the allowed_domains allowlist, rate-limited, honeypot-filtered, then the
 * answers are re-validated against the row's `steps` config (including
 * conditional-visibility rules) before storing to form_submissions and/or
 * delivering to a webhook / email per the row's settings.
 */
export async function OPTIONS(request: Request) {
  if (!formWidgetsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE_HEADERS });
  let allowedDomains: string[];
  try {
    allowedDomains = await getAllowedDomains();
  } catch (error) {
    if (error instanceof AllowedDomainsUnavailableError) {
      return NextResponse.json(
        { error: 'Widget access policy unavailable' },
        { status: 503, headers: corsHeaders(request, false) }
      );
    }
    throw error;
  }
  const origin = getRequestOrigin(request);
  const allowed = isOriginAllowed(origin, allowedDomains);
  return new NextResponse(null, {
    status: allowed ? 204 : 403,
    headers: corsHeaders(request, allowed),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!formWidgetsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE_HEADERS });
  const { id } = await params;

  const headers = (allowed: boolean) => corsHeaders(request, allowed);

  if (!UUID_RE.test(id)) {
    return NextResponse.json(
      { error: 'Invalid form id' },
      { status: 400, headers: headers(false) }
    );
  }

  let allowedDomains: string[];
  try {
    allowedDomains = await getAllowedDomains();
  } catch (error) {
    if (error instanceof AllowedDomainsUnavailableError) {
      return NextResponse.json(
        { error: 'Widget access policy unavailable' },
        { status: 503, headers: corsHeaders(request, false) }
      );
    }
    throw error;
  }
  const origin = getRequestOrigin(request);
  if (!isOriginAllowed(origin, allowedDomains)) {
    return NextResponse.json(
      { error: 'Origin not allowed' },
      { status: 403, headers: headers(false) }
    );
  }

  if (rateLimited(clientIp(request))) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: headers(true) }
    );
  }

  let body: {
    answers?: unknown;
    meta?: Record<string, unknown>;
    schemaFingerprint?: unknown;
    requestId?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON' },
      { status: 400, headers: headers(true) }
    );
  }

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    body.answers === undefined ||
    typeof body.answers !== 'object' ||
    body.answers === null ||
    Array.isArray(body.answers)
  ) {
    return NextResponse.json(
      { error: 'answers object is required' },
      { status: 400, headers: headers(true) }
    );
  }
  const answers = body.answers as Record<string, unknown>;
  if (typeof body.requestId !== 'string' || !UUID_RE.test(body.requestId)) {
    return NextResponse.json({ error: 'A valid requestId is required' }, { status: 400, headers: headers(true) });
  }

  const { data: row, error: loadError } = await supabase
    .from('form_widgets')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (loadError || !row || row.published !== true) {
    return NextResponse.json(
      { error: 'Form not found' },
      { status: 404, headers: headers(true) }
    );
  }

  const config = formConfig.formFromDbRow(row);
  if (mappingError(config)) return NextResponse.json({ error: 'Form delivery is not configured' }, { status: 503, headers: headers(true) });

  const suppliedFingerprint =
    typeof body.schemaFingerprint === 'string' ? body.schemaFingerprint : null;
  if (
    suppliedFingerprint &&
    suppliedFingerprint !== formConfig.formSchemaFingerprint(row)
  ) {
    return NextResponse.json(
      {
        error: 'FORM_SCHEMA_CHANGED',
        message: 'This form changed while it was open. Please reload and try again.',
      },
      { status: 409, headers: headers(true) }
    );
  }

  const answerShapeError = formConfig.validateAnswerShape(config, answers);
  if (answerShapeError) {
    return NextResponse.json(
      { error: 'FORM_SCHEMA_CHANGED', message: answerShapeError },
      { status: 409, headers: headers(true) }
    );
  }

  // Honeypot: silent success + drop when the invisible field got a value.
  const honeypot = clampString(
    (body.meta?.honeypot ?? answers['website'] ?? '') as unknown,
    2000
  );
  if (config.honeypotEnabled && honeypot) {
    return NextResponse.json({ ok: true }, { headers: headers(true) });
  }

  // Re-validate every visible field against its config (server is the source
  // of truth — never trust client-side validation).
  const allFields = config.steps.flatMap((s) => s.fields);
  const fieldErrors: Record<string, string> = {};
  const storedAnswers: Record<string, unknown> = {};
  let missingRequiredField = false;
  let originDomain = '';
  try {
    originDomain = origin ? new URL(origin).hostname : '';
  } catch {
    originDomain = '';
  }
  const sanitizedMeta = {
    referrer: clampString(body.meta?.referrer as unknown, 2000),
    userAgent: clampString(body.meta?.userAgent as unknown, 1000),
    originDomain,
    ip: clientIp(request),
  };

  for (const step of config.steps) {
    if (!formConfig.stepVisible(step, answers)) continue;
    for (const field of step.fields) {
      if (!formConfig.fieldVisible(field, answers)) continue;

      const value = formConfig.fieldAnswer(field, answers);
      const error = formConfig.validateFieldValue(field, value);
      if (error) {
        fieldErrors[field.id] = error;
        if (
          !suppliedFingerprint &&
          !(field.id in answers) &&
          (field.validation?.required ?? field.required)
        ) {
          missingRequiredField = true;
        }
        continue;
      }

      if (field.type === 'static-text') continue;
      // Keep hidden-field defaults (e.g. injected campaign tags) in the
      // submission payload alongside visible answers.
      const clean = Array.isArray(value)
        ? value.map((v) => clampString(v as unknown, 5000))
        : clampString(value, 5000);
      storedAnswers[field.id] = Array.isArray(value) ? clean : clean;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    if (missingRequiredField) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          message: 'This form changed while it was open. Please reload and try again.',
          fields: fieldErrors,
        },
        { status: 400, headers: headers(true) }
      );
    }
    return NextResponse.json(
      { error: 'Validation failed', fields: fieldErrors },
      { status: 400, headers: headers(true) }
    );
  }

  const submittedAt = new Date().toISOString();
  const summary = formConfig.summarizeAnswers(allFields, storedAnswers);

  // Resolve routing from private server-owned business configuration only.
  const business = await supabase.from('businesses').select('ghl_location_id,ghl_submission_field_id').eq('id', config.businessId).maybeSingle();
  if (business.error || !business.data?.ghl_location_id || !business.data?.ghl_submission_field_id) {
    return NextResponse.json({ error: 'Form delivery is not configured' }, { status: 503, headers: headers(true) });
  }
  const contact = contactAnswers(config.ghlFieldMapping, storedAnswers);
  if (!contact.email && !contact.phone) return NextResponse.json({ error: 'Email or phone is required' }, { status: 400, headers: headers(true) });
  const receipt = await supabase.rpc('form_accept_submission', {
    p_form: id, p_request: body.requestId, p_answers: storedAnswers, p_meta: sanitizedMeta,
    p_summary: Object.values(summary), p_revision: row.updated_at,
    p_location: business.data.ghl_location_id, p_summary_field: business.data.ghl_submission_field_id,
    p_payload: { ...contact, locationId: business.data.ghl_location_id,
      customFields: [{ id: business.data.ghl_submission_field_id, fieldValue: JSON.stringify({
        form: row.name, requestId: body.requestId, submittedAt,
        answers: storedAnswers, summary: Object.values(summary),
      }) }] },
  });
  if (receipt.error || !receipt.data?.id) {
    const conflict = receipt.error?.message.includes('request_conflict');
    return NextResponse.json({ error: conflict ? 'Request already used with different answers' : 'Unable to save submission. Please retry.' },
      { status: conflict ? 409 : 503, headers: headers(true) });
  }

  after(async () => {
  try { await deliverNextFormSubmission(receipt.data.id); }
  catch { console.warn('[form-submit] delivery queued for retry'); }
  if (receipt.data.duplicate) return;
  // 2) Webhook delivery (best effort — never fail the submission for it).
  if (config.submitWebhookUrl && process.env.DISABLE_EXTERNAL_DELIVERIES !== 'true') {
    await postWebhook(config.submitWebhookUrl, {
      formWidgetId: row.id,
      submittedAt,
      answers: storedAnswers,
      summary: Object.values(summary),
    });
  }

  // 3) Email notification (best effort).
  if (config.submitEmail && process.env.DISABLE_EXTERNAL_DELIVERIES !== 'true') {
    await sendSubmissionEmail(
      config.submitEmail,
      row.name,
      submittedAt,
      Object.values(summary)
    );
  }

  });
  return NextResponse.json({ ok: true, submissionId: receipt.data.id }, { headers: headers(true) });
}

async function postWebhook(
  url: string,
  payload: Record<string, unknown>
): Promise<void> {
  try { await deliverWebhook(url, payload); }
  catch (error) { console.warn('[form-submit] webhook delivery failed', error); }
}

async function sendSubmissionEmail(
  recipients: string,
  widgetName: string,
  submittedAt: string,
  answers: { label: string; value: string }[]
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ALERT_FROM || process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    console.warn('[form-submit] missing RESEND_API_KEY or ALERT_FROM — email not sent');
    return;
  }
  const to = recipients
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  if (to.length === 0) return;

  const lines = answers
    .map((a) => `${a.label}: ${a.value}`)
    .join('\n');

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from,
      to,
      subject: `New submission — ${widgetName}`,
      text: `A new submission was received via "${widgetName}".\n\n${lines}\n\nSubmitted: ${submittedAt}`,
    });
    if (error) console.error('[form-submit] Resend error:', error);
  } catch (err) {
    console.error('[form-submit] failed to send email', err);
  }
}
