# Built by Shah Widgets: GHL connection setup

Updated: 2026-12-08

Status: OAuth foundation implemented under [DEV-210](https://builtbyshah-team.atlassian.net/browse/DEV-210), with merge to `main` authorized. GHL is not activated. The database migration has only been exercised in isolated local PostgreSQL. No live credentials, account backfills, or lead writes have been performed. See the Jira delivery record for the final merge/deployment evidence.

## What we are connecting

Built by Shah is the agency in GoHighLevel. Each body shop is a sub-account, also called a location. Customers and leads are contacts within that location.

The **Built by Shah Widgets app** is the integration registration in GHL for this existing platform. There is one Client ID and Client Secret for the app. The agency administrator authorizes selected shops centrally; nobody needs to paste a separate token for each shop.

## Client registration

1. Create **Built by Shah Widgets** in the [GHL developer portal](https://marketplace.gohighlevel.com/).
2. Choose **Private**, target user **Sub-account**, installer **Agency Only**, and enable bulk installation. This allows agency authorization for work on sub-account contacts. See [installation guidance](https://marketplace.gohighlevel.com/docs/Authorization/TargetUserSubAccount/index.html).
3. Register this exact redirect URL under the app's authorization settings:

   `https://builtbyshahwidgets.com/api/integrations/ghl/callback`

4. Configure **AppInstall / INSTALL** and **AppUninstall / UNINSTALL** notifications to:

   `https://builtbyshahwidgets.com/api/integrations/ghl/webhooks`

5. Add every scope in the table below. The implementation rejects consent if any required scope is missing.
6. Generate Client Keys. Provide the **App ID**, **Client ID**, and **Client Secret** through the team's secure credential channel. Do not put the secret in source control, screenshots, Jira, or this document.

These routes exist in this branch but will only work on the registered domain after deployment. If GHL asks for logo, description, privacy-policy, terms, or support details, use the agency's real approved assets and URLs.

| Scope | Purpose |
| --- | --- |
| `oauth.readonly` | Discover locations where this app is installed |
| `oauth.write` | Obtain location access using the agency connection |
| `locations.readonly` | Read sub-account details for later business matching |
| `contacts.readonly` | Read contacts for planned imports and verification |
| `contacts.write` | Create/update leads in the planned delivery feature |
| `locations/customFields.readonly` | Read each location's custom-field definitions |
| `surveys.readonly` | Read historical submissions from the existing surveys |

The website audit identified GHL **surveys**, so `forms.readonly` is not required for those existing collectors. Add it later if native forms are brought into scope. Scope reference: [GHL authorization scopes](https://marketplace.gohighlevel.com/docs/Authorization/Scopes/).

## Server setup before the first connection

Set these server-only environment variables in the intended deployment:

| Variable | Value |
| --- | --- |
| `GHL_APP_ID` | Marketplace App ID, distinct from Client ID |
| `GHL_CLIENT_ID` | Client ID from Client Keys |
| `GHL_CLIENT_SECRET` | Client Secret from Client Keys |
| `GHL_REDIRECT_URI` | Exact callback URL above |
| `GHL_TOKEN_ENCRYPTION_KEY` | A new random 32-byte key, base64 encoded |

Generate the encryption key once in a secure local terminal:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Keep it stable and backed up in the secret manager. Changing it without re-encrypting credentials requires reconnection. Never use a `NEXT_PUBLIC_` prefix for any GHL credential. Existing Supabase service-role and session/auth configuration is still required.

Apply `supabase/migrations/20261208123107_ghl_agency_oauth.sql` through the approved deployment process. It adds four tables and three RPCs; it does not alter businesses or forms. It requires the standard Supabase roles `anon`, `authenticated`, and `service_role`. Do not paste it into production before release approval.

The migration is safe to reapply to its own schema: it serializes migration attempts, creates tables/indexes only if absent, replaces function definitions, and reapplies access restrictions without deleting credentials, accounts, OAuth state, or event history. It does not silently repair arbitrary incompatible schema drift; review any unexpected migration error.

Partial rollout is supported. Missing or blank GHL configuration returns **Setup pending** without querying GHL tables or contacting GHL. Supplying credentials before applying the migration makes the integration show **Unavailable**; the rest of Settings and the existing widgets still operate independently. Repeated synchronization does not create duplicate accounts. Consent codes remain deliberately one-use rather than retryable, and identified webhook events are deduplicated.

For a preview/pilot, use a separately registered HTTPS callback on that preview's exact origin and an isolated database. Plain HTTP is rejected because the OAuth state cookie is Secure. Using production callback configuration on another origin intentionally blocks Connect and Refresh requests.

## Connecting

1. Sign into the Widgets platform as an administrator.
2. Open **Settings → GoHighLevel → Connect GHL**.
3. GHL opens its consent screen. Sign in with the existing GHL account that has agency administrator access to **Built by Shah**.
4. For the first approved pilot, select one shop and authorize access using agency bulk installation. The returned token must have `userType: Company`.
5. Return to Settings. The platform saves the encrypted agency credentials and starts loading authorized accounts. Use **Refresh accounts** if the first background sync has not completed.
6. Verify the agency ID and the selected shop's location ID before proceeding to business mapping.

One agency consent flow normally covers the selected shops. The server refreshes expiring agency access automatically **when it is needed** by an account sync or server-side location request; there is no scheduled refresh job in this change. GHL rotates refresh tokens, so replacement credentials must be saved atomically. Revocation, an uncertain refresh outcome, a lost encryption key, or new scopes can require reconnection. See [GHL OAuth lifecycle](https://marketplace.gohighlevel.com/docs/Authorization/OAuth2.0/).

For a wider rollout, GHL offers all-sub-account installation and future-location authorization. Access is limited to the locations where this app is actually installed; owning a location ID alone never grants permission. See [app distribution](https://help.gohighlevel.com/support/solutions/articles/155000002141-marketplace-app-distribution-type).

## Implemented endpoints and storage

| Route | Behavior |
| --- | --- |
| `POST /api/integrations/ghl/connect` | Admin-only, same-origin OAuth initiation |
| `GET /api/integrations/ghl/callback` | Admin session + one-time browser/user-bound state validation; code exchange |
| `GET /api/integrations/ghl/status` | Admin-only status and location metadata, never credentials |
| `POST /api/integrations/ghl/sync` | Admin-only, same-origin complete installed-account reconciliation |
| `POST /api/integrations/ghl/webhooks` | Raw-body signature validation followed by lifecycle handling |

The API client uses current GHL **v3** contracts, verified on 2026-12-08:

- [`POST /oauth/token`](https://marketplace.gohighlevel.com/docs/ghl/oauth/get-access-token/index.html): form-encoded authorization-code exchange and refresh.
- [`GET /oauth/installed-locations`](https://marketplace.gohighlevel.com/docs/ghl/oauth/get-installed-location/): cursor pagination with `items` and `pagination`. A failed or partial fetch never replaces the local account list.
- [`POST /oauth/location-token`](https://marketplace.gohighlevel.com/docs/ghl/oauth/get-location-access-token/index.html): agency-to-location access. The server-only `accessForLocation()` helper validates installation permission before and after token issuance. Location tokens are issued on demand, not manually configured or persisted.

This implementation does not use the older camelCase `/oauth/installedLocations` or `/oauth/locationToken` paths.

`ghl_agency_connection` holds a single agency connection with AES-256-GCM encrypted tokens. `ghl_oauth_states` holds only hashes and short-lived consent metadata. `ghl_locations` holds account names, IDs, and installation state. `ghl_install_events` holds event IDs/type/timestamps, not raw webhook bodies. All four tables have RLS enabled, no browser policies, and no `anon` or `authenticated` table/RPC privileges. Only the server service role can access them.

Refresh ownership uses a database compare-and-swap. Only one request can spend a rotating refresh token; a failed or abandoned refresh requires reconnection rather than unsafe automatic reuse. Reconnecting creates a new connection epoch so an older request cannot replace fresh credentials. The platform remains pinned to the first agency/App ID; switching agencies requires a separately reviewed administrative reset.

The OAuth cookie is Secure, HttpOnly, SameSite=Lax and expires after ten minutes. State is tied to the administrator and browser and consumed atomically. Redirects use the configured origin, not an incoming Host or return URL. API responses are non-cacheable; errors never echo GHL response bodies or credentials.

## Lifecycle webhooks

Only the exact webhook POST bypasses dashboard session middleware. The handler verifies the `X-GHL-Signature` Ed25519 signature over the original raw bytes and caps request bodies at 64 KiB before parsing. The official old/new keys are accepted during the current rollover; the old key is automatically retired on **2026-12-21 at 07:30 UTC**, per the [GHL webhook guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/). Future key rotations require maintenance.

The parser accepts [AppInstall](https://marketplace.gohighlevel.com/docs/webhook/AppInstall/index.html) and [AppUninstall](https://marketplace.gohighlevel.com/docs/webhook/AppUninstall/index.html) variations: location events may omit `companyId` and uninstall events may omit `installType`. An unknown location is never authorized directly from a notification; an authoritative agency-list sync must confirm it.

When envelope IDs and timestamps are supplied, events are deduplicated and ordered, including protection against events predating the current consent. Older minimal payloads without those fields are conservatively handled at receipt time; they cannot be reliably ordered or deduplicated. A delayed minimal agency-uninstall notification can therefore require reconnection. Validate actual pilot payloads before broad rollout.

Location uninstallation removes access immediately. Installation creates a pending entry until verified against GHL. Agency uninstallation clears stored tokens and revokes all location access. Database failures return a retryable error rather than acknowledging lost work. Background sync failures leave a durable `needs_sync` flag, retried by **Refresh accounts** or the next server-side location request; this is not a background queue worker.

## Next phase: forms and historical imports

This connection is the prerequisite for the planned flow:

```text
Widget submit → validate and save in Supabase → business_id
→ verified businesses.ghl_location_id → authorized location access
→ map answers → send to GHL → record delivery status
```

The business mapping/backfill, custom-field mapping, durable delivery jobs, contact upsert, historical imports, and survey-triggered workflow changes are separate work. Connecting does not turn on form widgets or start posting leads. The public form feature gate remains unchanged.

For future delivery, derive the location from trusted business configuration, never a visitor-provided destination. Contact upsert is not a native GHL survey submission; existing survey-triggered workflows need explicit acceptance tests. Related delivery hardening: [DEV-77](https://builtbyshah-team.atlassian.net/browse/DEV-77), observed Open during intake.

## Release and rollback

Release order: approve migration/configuration and deployment → apply additive migration → configure server secrets → deploy this branch → complete one approved pilot consent → test account refresh, token renewal, signed lifecycle events, and reconnection → decide on broader authorization.

Monitor Settings status, pending accounts, failed syncs, and GHL webhook delivery logs. Do not log token responses, authorization codes, raw webhook bodies, or request URLs containing callback query parameters. Keep credentials out of screenshots and incident reports.

Rollback application code to the prior release to remove the connection UI/routes. Leave the additive tables in place for recovery unless a separately approved data-removal plan is required. If access must be stopped, uninstall/revoke in GHL and remove server secrets under the approved operational procedure. Rolling back code alone does not revoke provider access.

Local verification and the proposed Jira delivery record are recorded in `docs/ghl-oauth-delivery.md`. Live end-to-end OAuth remains pending the client's app credentials and an approved deployment/pilot.
