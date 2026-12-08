# GHL agency OAuth — DEV-210 delivery record

Date: 2026-12-08

## Jira delivery record

**Project:** BBS Software Support (`DEV`)

**Label:** `bbs-widgets-software`

**Title:** GHL agency OAuth foundation: safe partial rollout and merge to main

**Key/status:** [DEV-210](https://builtbyshah-team.atlassian.net/browse/DEV-210), Work in progress. User authorized merging to main and Jira documentation on 2026-12-08. Final commit/PR and observed deployment evidence are recorded on the issue. Live GHL activation remains pending. Related [DEV-77](https://builtbyshah-team.atlassian.net/browse/DEV-77) concerns form delivery, not this connection foundation.

### Goal

**Outcome:** An administrator can authorize the Built by Shah agency once, view installed sub-accounts, and let the backend manage location access without manually configured per-shop tokens.

### Context

- The existing Settings screen had no GHL authorization controls or credential store.
- The forms/data-import plan needs a verified agency-to-location authorization boundary first.
- Public widget configuration is not an appropriate place for provider credentials.

### Scope and implementation

1. Add a Settings connection panel and admin-only OAuth initiation/callback/status/sync routes.
2. Store encrypted credentials and short-lived state hashes in service-role-only tables.
3. Implement current GHL v3 code exchange, safe rotating refresh, cursor-paginated installation discovery, and a server-only location-token helper.
4. Verify signed lifecycle notifications, revoke removed access, and reconcile newly installed accounts.
5. Add isolated PostgreSQL, route/security, and desktop/mobile browser coverage; document registration, deployment, and pilot steps.

Out of scope: enabling public forms, business backfill, contact writes, historical imports, durable lead-delivery jobs, live account installation, and deployment.

### Acceptance criteria

1. A logged-in Widgets administrator can start consent from the configured origin; other users/origins cannot.
2. A one-time callback associated with the same user/browser saves only encrypted credentials for a Company token with the required scopes.
3. Settings shows connection status and authorized account metadata without exposing credentials.
4. Expiring credentials rotate under a single database refresh owner; uncertain outcomes require reconnection.
5. Account authorization is reconciled from complete provider responses; stale snapshots and concurrent revocations cannot restore revoked access.
6. An approved live pilot completes consent, refresh, uninstall/reinstall, and reconnection checks before broad rollout. **Pending client credentials and release approval.**

## Workspace

- Branch: `codex/ghl-agency-oauth`.
- Based on freshly fetched `origin/main` at `2da6eff`.
- Isolated worktree: `.worktrees/ghl-oauth` under the original repository.
- Original checkout changes, including review-sync edits and prior audit reports, were preserved.
- Push, merge to main, and Jira documentation authorized by the user. No live migration or GHL authorization/provider mutation is part of this merge. Existing Git-connected hosting may deploy the dormant application routes automatically.

## Initial implementation verification

| Check | Result |
| --- | --- |
| `npm run lint` | Pass, with five existing font/image warnings outside this change |
| `npm test` | Pass: 251 unit tests, one guarded live RLS test skipped; one existing local embed test skipped; initial eight GHL browser cases passed |
| Final `npm run test:e2e:ghl` after contrast/error-message refinements | 10 passed at 1280×900 and 390×844 |
| `npx tsc --noEmit` | Pass |
| `npm run build` | Pass with placeholder build credentials; widget bundle size gate also passed |
| `git diff --check` | Pass |

The initial 41 GHL unit/database cases cover encryption tampering and company binding, one-time consent state, scoped agency tokens, simultaneous refresh attempts, uncertain refresh outcomes, stale refresh locks, callback redirects/cookies, auth and Origin restrictions, credential-free status output, webhook signatures/body limits, middleware admission, cursor pagination, and lifecycle ordering.

The migration tests execute the actual migration in in-memory **PGlite PostgreSQL** with Supabase-style roles. They test denied browser-role reads and RPC execution, RLS flags, atomic state consumption, agency pinning, connection-epoch replacement, single refresh ownership, stale snapshots, duplicate events, future-account verification, and agency revocation. They are not a substitute for validating PostgREST and the deployed Supabase project during the approved pilot.

Browser tests render the real connection component and shared UI/CSS with synthetic HTTP responses. They check keyboard consent initiation, POST behavior, safe callback messages, account refresh, revoked/setup-pending states, readable button contrast (at least 4.5:1), button height, and no horizontal overflow. Desktop and mobile screenshots were visually inspected. They do not call real GHL or bypass deployed dashboard authentication.

Screenshots are produced under `test-results/ghl.connection-callback-st-1e6db-esh-render-without-overflow-{desktop,mobile}/ghl-connected.png` (ignored generated artifacts).

The existing guarded live RLS and local embed tests were skipped because dedicated isolated Supabase credentials were not supplied. Live mutation and canary suites were not run. No production services were used for tests.

## Review findings and disposition

- **Provider contract drift:** verified current GHL v3 endpoints, form encoding, optional installation flag, cursor response shape, and official webhook keys against primary documentation; corrected older endpoint assumptions.
- **Lifecycle payload variations:** accepted documented missing company/install-type fields; unknown locations trigger verification instead of immediate authorization. Minimal events without IDs/times cannot be ordered reliably and are handled conservatively, as documented in the setup guide.
- **Refresh/reconnect races:** compare-and-swap and connection epochs prevent concurrent refresh reuse and stale token replacement; uncertain outcomes fail closed.
- **Stale sync/revocation:** database transactions preserve newer lifecycle changes, reject obsolete connection epochs, and prevent an older account snapshot from replacing a newer snapshot.
- **Settings regression:** existing allowed-domain tests now isolate the separately covered GHL panel; domain-add/edit/delete coverage still passes.
- **UI review:** fixed a browser-fixture environment issue, improved primary-button contrast using the existing dark accent palette, and guarded unknown callback messages against inherited object-property names.
- No unresolved local correctness finding identified. Real consent and actual GHL lifecycle payloads still require pilot validation.

## Merge-readiness verification (2026-12-08)

- `npm run lint`: pass, five pre-existing font/image warnings.
- `npm test`: 258 unit/database tests passed; 10 desktop/mobile GHL browser tests passed. One guarded live RLS test and one existing local embed test skipped without dedicated isolated Supabase credentials.
- `npm run test:e2e:loader`: all 16 synthetic widget-loader cases passed, including badge, carousel, dynamic remount/deduplication, and Before/After behavior at desktop/mobile widths.
- `npm run build`: pass, including TypeScript and widget bundle-size gate, with all five GHL environment variables explicitly blank and placeholder Supabase build credentials.
- `git diff --check`: pass.
- No runtime code changes were needed for missing-configuration isolation; targeted tests confirm each missing variable leaves setup pending and prevents storage/provider operations.
- The existing `origin/main` baseline was still `2da6eff`. Its primary `Vercel – custom-widgets` deployment was successful; the separate `Vercel – custom-widgets-phi` deployment was already failed before this change. Final PR/merge/deployment observations belong to DEV-210.

## Release handoff

Merge hardening adds seven regression cases (48 GHL cases total): five missing-configuration cases, replaying the populated migration twice while preserving data and restrictions, and repeated location reconciliation without duplicate accounts. The additive migration now uses transactional serialization, `IF NOT EXISTS` for tables/indexes, and `CREATE OR REPLACE FUNCTION`; it performs no data reset. Setup pending and unavailable storage remain isolated from the rest of Settings. Current full-suite and merge results are recorded in DEV-210.

See [setup and operations](ghl-agency-oauth-setup.md) for exact environment variables, callback/webhook URLs, required scopes, migration, and rollback sequence.

The code may be deployed while GHL is unconfigured. Before activating the integration, obtain App ID, Client ID, and Client Secret; generate and store the encryption key; approve/apply the additive migration and configuration; then authorize one approved pilot shop. Main merge and Jira updates are already authorized; live migration and pilot activation remain separate operational steps.

The existing form-widget gate remains unchanged. There is no business-location backfill or automatic lead posting in this release. Rolling back the application leaves the additive connection tables available for recovery; stopping provider access requires explicit GHL revocation/uninstallation as well.
