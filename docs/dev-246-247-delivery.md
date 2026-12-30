# DEV-246 / DEV-247 delivery evidence

## Approved design

User approved 30 days of raw timings and 13 months of daily summaries on
30 December 2026. One snapshot per document/API origin at 30 seconds or pagehide,
whichever comes first; at most 100 unique widget IDs. Repeated placements of the
same ID aggregate image errors and retain the first image load time. Dynamically
added widgets after the snapshot are excluded. No IP, full URL, user-agent, image
URL or stable visitor identifier is persisted. A renderer-missing signal requires
data.js to arrive; a page where both scripts fail remains unobservable.

## Implementation

- DEV-246: successful data.js retains its 24-hour fresh lifetime and gains seven
  days of stale-while-revalidate at Vercel only. Browser and other-CDN revalidation,
  legacy JSON, renderer caching and no-store responses retain their policies.
  Hard tag deletion remains the save mechanism. The current main branch has
  already removed save-time warm probes. A fully evicted entry still requires an origin trip.
- DEV-247: bounded batch intake accepts old payloads; allowlists connection/screen
  values, booleans and timings. Maximum 48 KB request and 100 records. Existing
  caller/host admission remains. IP rate-limit state is ephemeral and capped at
  10,000 entries; it remains instance-local, not a distributed abuse guarantee.
- Before/After images retry once using a cache-busting query, then show an image
  unavailable fallback. New random-UUID image uploads cache for a year and never
  overwrite files. Existing storage objects are not modified.
- Additive migration provides daily summaries and an invoker-only maintenance
  function. An expired UTC day is aggregated and deleted in the same transaction.
  Yesterday's totals are recomputed idempotently. RLS and explicit grants restrict
  access. Settings continues its indexed, bounded latest-100 query (no exact count).
- Based on current origin/main (faaebe7), preserving its lazy images, hardened
  upload validation, bounded rate limiter, auth, form delivery and mobile editors.
  Initial testing was against an older workspace; current-main verification follows.

## Evidence so far

- Unit suite: 156 passed; one credential-dependent test skipped.
- Initial loader suite: 5 passed, including nine placements/one request, missing
  renderer, image fallback, and duplicate renderer behavior.
- Isolated PostgreSQL 17: both migrations apply; rollup-before-delete, repeat-run
  idempotence, delay counts and role restrictions pass.
- Production webpack build passed. Later edits need their final verification.
- No production deployment or performance improvement has been established yet.

## Release gates

1. Run lint, unit tests, loader tests and production build on final revision.
2. Deploy preview with BBS_CACHE_PROBE=true. The preview-only cache probe uses no
   database. Verify MISS -> HIT -> STALE -> refreshed response; POST purges only
   the probe tag; next GET must have a new generated timestamp. Execute the returned
   collector source in a browser to catch production serialization problems.
3. Verify save-then-load on an isolated preview widget before production promotion.
4. Apply the additive migration with approval, before deploying new intake code.
5. Verify raw legacy and v2 inserts, RLS and Settings query latency. Approve and
   enable scheduled retention only after verifying rollups and recording counts.
   With pg_cron available, schedule hourly:
   `select cron.schedule('widget-timing-retention','17 * * * *','select public.maintain_widget_timings()');`
   Catch up historical expiry one day per invocation, checking rollup counts before
   continuing. Never claim retention is current until the oldest raw row is within
   30 days. No unapproved deletion or scheduling is performed by the migration.
6. Verify production renderer aliases, data.js cache behavior, actual widget mount,
   image fallback, one beacon per page and Settings recent loads.

## Measuring improvement

Historical Jira baseline (15–29 December): data.js >=200 ms slower than renderer
in 13.3% of observations, 46.5% for widgets below five daily loads. Recorded page
views with a widget file >=1 second: 14.7%; >=3 seconds: 3.4%. These are supplied
baseline figures, not independently reproduced measurements in this change.

For nine placements, the expected request reduction is 9 -> 1 (88.9%), verified
in the browser fixture. This is a request-count improvement, not a measured
production speed increase. Image lifetime changes from the storage default to
31,536,000 seconds for new uploads; it does not reduce first-download file size.

After 14 complete production days, set the real deployment timestamp in
scripts/widget-timing-report.sql and run its read-only comparison. Compare
connection/screen cohorts, paired-script timings, low-traffic widgets, image
timings and failure counts. Keep telemetry versions separate: v1 counted
placements and omitted renderer failures; v2 counts unique widget IDs per page
and includes those failures. Rising observed failure counts may reflect improved
detection. Unsupported connection APIs are recorded as unknown. first_image_ms
is elapsed page-navigation time at first successful image load, capped at 60s.

## Rollback

Revert the code deployment; additive columns and summary table can remain. Stop
the named cron job separately. Raw records deleted after approved rollup cannot
be recreated by reverting code; use the retained aggregate history or a backup.
