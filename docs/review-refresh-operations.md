# Automatic review refresh

## Admin history and manual starts

The admin sidebar's **Review refreshes** page lists one row per cycle. Select a
cycle for all business outcomes, image warnings, review targets, timestamps and
widget links. Both tables use cursor pagination with automatic load-on-scroll
and a keyboard-accessible Load more button. Search and filters run in the
database; changing them resets pagination. Date filters use UTC calendar dates;
timestamps display in the viewer's local timezone, with UTC available on hover.

Apply `20261210095742_review_refresh_history.sql` before deploying these screens
or the updated worker. It adds private execution history and narrow service-role
RPCs. Anonymous and ordinary authenticated users cannot call these RPCs. The
admin routes verify the user's server-trusted admin role; the trigger also
requires a same-origin POST. The private schema must remain unexposed.

For immediate **Refresh all businesses**, configure the server-only Vercel
Production variable `REVIEW_REFRESH_GITHUB_TOKEN` and redeploy. Use a fine-grained
token restricted to `Built-by-Shah-LLC/custom-widgets`, with Actions read/write.
The application dispatches only `refresh-reviews.yml` on `main`, in execute mode.
Without this credential the button is disabled and the page explains why;
history, timestamps and the existing automatic scheduler remain available.

Apply `20261211094047_review_refresh_request_safe_update.sql` before enabling
manual starts. PostgREST loads `safeupdate`, so the schedule update must explicitly
target `WHERE singleton=true`. Verify a real authenticated app start after adding
the credential; a direct database test does not reproduce API session extensions.
On a disposable database that permits loading the extension, set
`REVIEW_REFRESH_TEST_SAFEUPDATE=true` for `scripts/verify-refresh-history.mjs`.

The button asks for confirmation because it consumes scraper credits. It creates
one durable manual cycle under the schedule row lock, then dispatches GitHub
immediately. It resumes an existing active cycle rather than creating a second
one. Repeated dispatches are throttled and the coordinator lock still prevents
overlapping workers. A new manual cycle resets the next due date to ten days
from its creation; all existing credit guards remain in force. GitHub can queue
a dispatch, so requested/worker-started/finished times are shown separately.
If dispatch fails or times out, the saved cycle and a readable error remain
visible. An ordinary scheduled worker can also resume it. Retry starts do not
reset the ledger or business results. Manual requests have a five-minute
new-cycle cooldown; dispatch retries have a one-minute cooldown.

Both review editors display the business's **last successful review refresh**.
Partial results preserve this value. Manual publication failures do not advance
it. Existing ambiguous partial timestamps are cleared unless a successful
worker job supplies a verifiable previous date. Image warnings are shown
separately in history: review fetching may finish while some images fail.

History covers all-business worker cycles, including those requested in the
app. Existing individual-business editor fetches update the business timestamp
but do not become all-business history rows. Old cycle/job records are retained;
unknown historic business-start times display as a dash. GitHub execution links
are recorded only after this release. Historical business names are snapshotted
and removing a business no longer removes its job history. A deleted business's
pending job is marked failed on the next worker claim pass.

Verify with `node scripts/verify-refresh-history.mjs` before applying the migration
(rollback-only database checks), `npm run test`, and
`npx playwright test --config playwright.refresh.config.ts`, plus lint/build and
the existing widget-loader suite. The new browser suite uses synthetic fixtures
and cannot start a real GitHub run or spend scraper credits.

Rollback: remove the dispatch token to disable manual starts (redeploy the app),
or revert the app/worker code. Retain the additive database history and ledger.
The scheduling flag described below independently controls scheduled workers.

GitHub Actions wakes hourly at minute 17. Supabase stores a ten-day cycle, one
job per business, page checkpoints, review IDs seen in that cycle and a credit
ledger. Every business is included, even if it has no widget. Each refresh fetches
the **latest 500 reviews at most**, using newest-first pagination. The business's
Google review count remains its full total. Provider limits can produce partial results.

## Setup and activation

1. Apply `20261207105618_scheduled_review_refresh.sql` using the repository's
   approved migration procedure. It creates only private worker state.
2. Create GitHub environment `review-refresh-production`, restricted to `main`.
   Set secrets `DATABASE_URL` (direct or **session** pooler port 5432),
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SCRAPEDO_TOKEN`.
3. Set repository variable `REVIEW_REFRESH_PROJECT_REF` to the approved Supabase
   project reference. Leave `REVIEW_REFRESH_ENABLED=false` during rollout.
4. Run the preflight and authorized pilot below. Inspect account balance, partial
   businesses, images, stored reviews and public widgets.
5. Merge the PR, then use **Run workflow** for `preflight` and one `execute` run
   on `main`. Verify the GitHub runner can fetch, store media and save progress
   before setting `REVIEW_REFRESH_ENABLED=true` to enable scheduled work.
   An unfinished pilot resumes from its saved progress. Starting a cycle sets
   the next due date ten days ahead; merging does not force a fresh cycle.
   Manual `execute` also respects due time; it does not force a new cycle.

GitHub only registers schedule and workflow_dispatch from the default branch.
Before merge, run the same worker locally. This workflow never executes from a
PR, push, fork or arbitrary branch. Do not use `pull_request_target` for secrets.
Standard Linux runners in this public repository are free under current GitHub
policy. Scheduling is best effort, not an exact-time SLA; public repositories'
schedules can be disabled after 60 days without repository activity. Check the
Actions page/heartbeat if work is overdue and re-enable a disabled workflow.

## Local commands

Provide the four secrets in `.env.local` or an external file selected by
`REVIEW_REFRESH_ENV_FILE`. Supply `REVIEW_REFRESH_PROJECT_REF` explicitly.

```sh
npm run reviews:refresh              # read-only quota/count preflight
npm run reviews:refresh -- --execute # one bounded invocation; resumes the active cycle
npm run reviews:refresh -- --status  # latest cycle and per-business results
```

`REVIEW_REFRESH_MAX_SECONDS` defaults to 2400 (maximum 14400).
`REVIEW_REFRESH_MAX_REQUESTS` defaults to 5000; set it to a small value for a
pilot segment. These limit one invocation, not the persisted cycle budget.
`REVIEW_REFRESH_REPORT` optionally writes a private local JSON receipt. Do not
commit receipts or credentials. The Actions summary includes only aggregate
counts, IDs and credit use; job logs never include tokens or upstream bodies.

## Correctness and failure handling

- A PostgreSQL session advisory lock prevents overlapping scheduled/local
  invocations. Three workers use separate database connections and claim
  different businesses with expiring leases. All credit reservations serialize
  against a shared quota row. Closing a crashed coordinator connection releases
  the invocation lock; abandoned business leases expire after 15 minutes.
  Transaction-pooler URLs are rejected because they cannot hold session locks.
- Reserve 10 credits durably before each paid request. Save a successful page
  before photo processing. A crash in the HTTP/checkpoint gap may charge twice
  on retry, but both requests remain budgeted. Never assume an errored response
  was free. Use actual cost headers when provided; missing headers retain the
  conservative reservation. Unexpected higher pricing pauses further requests.
- Enforce 50,000 credits per cycle, 200,000 in **any rolling 31 days**, and a
  50,000-credit account reserve. The rolling ceiling deliberately does not
  assume a billing-reset date. Workers share one account check per minute under
  the quota lock, plus remaining-credit response headers. Temporary failures of
  the free account endpoint get at most three attempts before pausing; invalid
  credentials stop immediately. Other applications using this account can race
  these checks.
- Newest-first pagination persists each page. There is no relevance fallback:
  that would mix older reviews into a latest-only refresh. Repeated cursors,
  premature missing cursors or two stagnant pages stop with partial status.
  Missing totals and incomplete provider results stay partial.
  Three page-processing failures mark that business failed. No endless retry.
- Review upserts, seen IDs and pagination advancement commit together. Existing
  reviews and exclusions are preserved. Missing provider rows are not deletions.
  Review photos **and reviewer avatars** are downloaded by the background worker,
  uploaded to Supabase, and byte-verified through the public Supabase URL. Existing
  Supabase objects are reused. Legacy Google media among the latest 500 candidates
  is migrated before publication, including candidates retained after partial results.
  Failed images preserve a previous Supabase URL where available; otherwise the
  widget uses no image/its initials placeholder. There is no Google fallback.
  Failures are recorded and make the cycle report errors.
- At the end of a business, all stored reviews are loaded via SQL (no Data API
  row limit). Current widget settings are locked and used to compute displayed
  reviews. Widget caches, business diagnostics and job completion commit in one
  transaction. Partial results may improve caches, but never advance the last
  successful refresh timestamp. Public responses retain the existing
  displayed-review limit. Completed refreshes publish only reviews seen in this
  cycle (at most 500), so stale relative dates from older cycles cannot displace
  the new results. Partial results prefer this cycle's rows and retain older
  candidates to avoid emptying an existing widget.
  Public and client mappers also strip unmigrated Google image URLs from legacy
  snapshots, so loading a widget never downloads those sources. Only the
  background worker downloads source images; widget media requests go to Supabase.
- Completed partial/failed jobs are reported and attempted again in the next
  ten-day cycle. They do not consume the retry budget hourly. Interrupted jobs
  remain pending and resume in the next invocation. A long cycle must finish
  before another starts. New businesses join the next cycle.
- The Actions run fails on a budget pause or a completed cycle with errors.
  Enable GitHub Actions failure notifications. This does not provide an
  independent dead-man monitor if GitHub stops scheduling entirely.

## Inspect and stop

Read `review_refresh.runs` for status, heartbeat and pause reason;
`review_refresh.jobs` for per-business status; `review_refresh.requests` for
charges. These tables have RLS enabled and no public/anon/authenticated grants;
the schema must stay outside the exposed Data API schemas.

Set `REVIEW_REFRESH_ENABLED=false` to stop future scheduled workers, and cancel
any currently running Actions job. A local pilot must be stopped locally.
Existing review/widget data remains usable. Resume with the same worker after
fixing the cause. Do not delete the ledger to bypass budgets or blindly reset
partial jobs. The migration is additive; rollback normally leaves its tables
in place and disables scheduling.

## Verification

Run the refresh policy/worker tests, full unit suite, lint and production build.
Use the loader tests for public payload regressions; ordinary local E2E skips
without isolated credentials. Verify production migration grants and perform
an explicitly authorized pilot before activation. A successful partial scrape
is not evidence that every Google review was retrieved.
