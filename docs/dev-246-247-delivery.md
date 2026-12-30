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

## Verified release, 30 December 2026

- Revision: 6aee025, based on origin/main faaebe7. Production deployment
  dpl_B4xe96oe3PZbNVXAjREX71NbYWsM at https://builtbyshahwidgets.com.
- Final preview: https://custom-widgets-1zx4wsxax-built-by-shah-llc.vercel.app.
- Lint passes. Unit suite: 344 passed; one optional integration test skipped.
  GHL browser suite: 10 passed. Loader suite: 20 passed. Local database-backed
  embed suite skipped because dedicated E2E credentials were not configured.
- Standard production build passes, including the unchanged renderer size gate:
  78,993 bytes raw and 23,411 bytes Brotli. Production renderer bytes match local.
- Preview CDN: MISS -> STALE (same body) -> HIT (refreshed body). After hard tag
  deletion, the next request returned REVALIDATED with fresh content. Browser
  Cache-Control remains public, max-age=0, must-revalidate throughout.
- Preview and production browser checks at 390px and 1280px: nine mounted
  placements, exactly one beacon, no JavaScript errors. The browser harness
  captures POSTs; live intake storage was checked separately with disposable rows.
- Production renderer stable/API/historical aliases return 200 and identical
  ETags. data.js returns HIT. The preview-only probe returns 404/no-store in prod.
- Mobile screenshots inspected: real Before/After images render correctly and
  fallback messages remain readable outside the slider handle.
- Both migrations and atomic retention/idempotence/role tests passed on isolated
  PostgreSQL 17. Production migration applied. Summary RLS enabled, anon read and
  maintenance execute denied, service-role insert allowed.
- Production retention preserved 1,729,974 expired rows across 69 UTC days in
  summaries before deleting them. Oldest remaining raw row: 2026-11-30 00:00 UTC;
  approximately 710,381 raw rows remain. This is about a 71% reduction in raw row
  count. It is not a claim of immediate physical disk space reclamation.
- Latest-100 Settings query: 372 ms before, 425 ms after (single observations,
  no demonstrated speed improvement). A post-retention exact count completed in
  16.5 seconds; Settings never uses that count.
- Hourly pg_cron maintenance configured at minute 17; an actual cron run
  succeeded at 18:35 UTC on 30 December. Its own run history is limited to seven
  days. Retention uses complete UTC days (30 complete days plus the current day).
- Live legacy and v2 timing intake both returned 204 and stored the expected
  fields. The two disposable verification rows were removed afterward.
- Production latency improvement and 14-day connection cohorts are PENDING.
  Both tickets stay Work in progress until that observation evidence is recorded.

## Release gates

1. Completed: lint, unit tests, loader tests and production build on final revision.
2. Deploy preview with BBS_CACHE_PROBE=true. The preview-only cache probe uses no
   database. Verify MISS -> HIT -> STALE -> refreshed response; POST purges only
   the probe tag; next GET must have a new generated timestamp. Execute the returned
   collector source in a browser to catch production serialization problems.
3. The synthetic preview probe verified the hard tag deletion used by save paths.
   No customer widget configuration was edited during verification.
4. Apply the additive migration with approval, before deploying new intake code.
5. Verify raw legacy and v2 inserts, RLS and Settings query latency. Approve and
   enable scheduled retention only after verifying rollups and recording counts.
   With pg_cron available, schedule hourly:
   `select cron.schedule('widget-timing-retention','17 * * * *','select public.maintain_widget_timings()');`
   Catch up historical expiry one day per invocation, checking rollup counts before
   continuing. Never claim retention is current until the oldest raw row is within
   30 days. The approved scheduling was applied separately; the migration itself does not schedule deletion.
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

## Sources

- Jira: https://builtbyshah-team.atlassian.net/browse/DEV-246 and
  https://builtbyshah-team.atlassian.net/browse/DEV-247.
- Vercel cache header semantics: https://vercel.com/docs/caching/cache-control-headers.
- Supabase cron scheduling: https://supabase.com/docs/guides/cron/quickstart.
- Local evidence: reports/dev-246-247 (HTTP, browser, intake and per-day retention receipts).

## Handoff

- Jira comments 11293 (DEV-246) and 11294 (DEV-247) contain release evidence;
  both statuses are Work in progress pending the 14-day impact report.
- Push and merge approval was received on 31 December 2026 for branch
  codex/dev-246-247 after the verified checks. The final merge and deployment
  receipt is recorded in the Jira tickets and linked pull request.
- Verified live report window begins 2026-12-30T18:33:04.901Z. The full 14-day
  comparison can run after 2027-01-13T18:33:04.901Z (13 January, 11:33 PM Pakistan).
  A one-time local Codex report automation (widget-performance-comparison) is
  scheduled for 14 January 2027 at 09:00 Asia/Karachi. It requires this computer
  and its authorized database connection to be available.
- Previous production deployment for code rollback:
  dpl_H6mB2C2hV2pkqp79rAS2XgkHq3Gv.

## Repository integration, 31 December 2026

- Pull request: https://github.com/Built-by-Shah-LLC/custom-widgets/pull/39.
- The real production project check, Vercel - custom-widgets, passed.
- The duplicate personal project custom-widgets-phi fails because it lacks
  SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. The same check already failed on
  unchanged main faaebe7. This is recorded as an existing configuration issue;
  no credentials were copied to that duplicate project and no required branch
  protection was bypassed. GitHub reports main is not branch-protected.
- The temporary Vercel automation bypass used for preview verification was
  revoked after the checks; production verification used public URLs.
