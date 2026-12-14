# Multi-step form delivery (DEV-213)

The form server saves every accepted submission in `form_submissions` and creates its `form_ghl_deliveries` job in the same transaction. A success screen confirms durable receipt; GHL delivery may finish later. The client keeps the same request UUID when retrying the same answers. Replays cannot create a second submission; reuse with different answers returns 409.

## Authorization and routing

The existing Settings OAuth flow connects the agency and discovers installed sub-accounts. Tokens remain encrypted server-side. Every delivery obtains location access through `accessForLocation`, which verifies the current installation and connection before returning a token. Revoked/uninstalled/unmapped accounts cannot receive a lead through a fallback account.

The destination is `form_widgets.business_id` → `businesses.ghl_location_id`. The visitor cannot choose or override it. `businesses.ghl_submission_field_id` selects a dedicated contact **LARGE_TEXT** custom field belonging to that location. `form_widgets.ghl_field_mapping` maps stable form field IDs to email, phone, name, firstName or lastName. At least one mapped email/phone must be required and unconditional. Use international phone numbers. All answers, labels, form name, request UUID and submission time are serialized into the custom field. This field holds the latest delivered submission; Supabase retains every accepted submission. Existing GHL tags and DND settings are not replaced.

Contact delivery uses GHL v3 `POST /contacts/upsert`, with `createNewIfDuplicateAllowed: false`. GHL matches by the location's duplicate-contact settings. A contact upsert is not a native GHL form/survey submission; workflows triggered by native surveys must be configured to use the contact/custom-field change instead. This release does not modify GHL workflows or send campaigns.

## Activate later

1. Set `GHL_APP_ID`, `GHL_CLIENT_ID`, `GHL_CLIENT_SECRET`, `GHL_REDIRECT_URI` and a stable base64 32-byte `GHL_TOKEN_ENCRYPTION_KEY` in Vercel. Use the registration instructions in `docs/ghl-agency-oauth-setup.md`. Never put secrets in Git/Jira/browser configuration.
2. Connect GHL in Settings as the agency admin, install the app for the intended shops and refresh accounts. Required scopes include `contacts.write`, `contacts.readonly`, `locations/customFields.readonly`, plus the foundation's OAuth/location scopes.
3. Populate verified `businesses.ghl_location_id` values. Do not infer matches from similar names. Create a dedicated contact large-text custom field for the latest widget submission and populate `ghl_submission_field_id`. Both can be selected and verified in a form editor's Settings → GHL delivery → Save business destination.
4. In each form's Settings, select its business and map contact fields. Check Publish and save. Publishing checks account authorization and custom-field ownership. Existing forms migrate as drafts. They do not accept leads simply because an ID is filled in.
5. Enable `FORM_WIDGETS_ENABLED=true` in the application's environment. The public form renderer is loaded from `/form-widget.js` only for forms. Public bootstrap responses contain no business routing, mappings or delivery settings.
6. Configure the same random secret (at least 32 characters) as `FORM_DELIVERY_WORKER_SECRET` in Vercel Production and this repository's GitHub Actions secrets. `.github/workflows/form-delivery.yml` runs every five minutes. Immediate delivery also runs in Next.js `after` following receipt.
7. Add the hosting site to the platform's existing domain allowlist and use the form's normal embed snippet. Submit a clearly labeled pilot lead. In editor Settings → Saved submissions, verify its stored answers, destination, delivered status and contact ID. Read the contact back in that exact GHL sub-account. Only then enable client forms broadly.

## Retry and operations

The worker leases one job for five minutes using `FOR UPDATE SKIP LOCKED`. Retries use bounded exponential backoff (one minute through one hour), with eight attempts before a visible failed state. Interrupted final attempts become failed when the next worker polls. The worker route requires a constant-time comparison against its bearer secret; admin submission views and retry controls require an admin session. Only failed jobs can be manually reset. Lease IDs prevent an old worker acknowledging a newer attempt.

The accepted job keeps its original destination and payload even if business settings change later. Changing a business mapping affects future submissions only. Repair wrongly queued routing deliberately after investigation; the retry control does not silently reroute captured leads. Timeout/acknowledgement failures retry contact upsert; GHL does not provide a general idempotency key here. Upsert avoids intentionally creating duplicate contacts but provider workflows may observe repeated updates. Concurrent submissions from the same contact can update the summary in delivery order.

`DISABLE_EXTERNAL_DELIVERIES=true` stops GHL, optional webhook and email sends while retaining accepted submissions and queued jobs. `FORM_WIDGETS_ENABLED=false` stops public form rendering/intake globally. Unpublishing an individual form stops new intake; already open cached renders receive a rejection at submission. Webhook/email remain best effort and are not part of the durable GHL queue.

Do not delete accepted leads as a way to clear a delivery failure. Foreign keys prevent deleting forms with submissions or deleting submissions with delivery records. The admin history is paged, and provider failures store sanitized error codes rather than raw response bodies or credentials.

## Migration, checks and rollback

Apply only `20261214125211_form_ghl_delivery.sql` after validating it under rollback. The repository has older migration history requiring reconciliation; do not run a full production `db push`. The additive migration leaves all business IDs empty and all existing forms unpublished. It removes legacy public form-table reads; public rendering already uses the server's allowlisted response.

Run unit/PostgreSQL tests, lint, build, `npm run test:e2e:forms`, existing GHL tests and loader regressions. The synthetic browser tests exercise the real editor and both real embed bundles, including a failed request retried with the same UUID. They do not prove a live GHL write. Production activation evidence must name the actual verified account/contact receipt.

Rollback application changes or disable the form flag and worker. Retain the additive schema, submissions and delivery records. Do not restore public table access or cascade deletion. Reverting code is not provider revocation.

## Delivery evidence — 14 December 2026

The full test suite passed 327 unit/database tests (one isolated test skipped), ten GHL browser regressions, and the expected isolated-database browser skip. Seventeen loader regressions and four form desktop/mobile tests passed separately. Final targeted intake checks also verified that hidden campaign fields reach the full GHL payload. Lint passed with five existing warnings; production build passed. Screenshots were inspected at desktop and 390px widths.

Review corrected Preact input-event handling, ensured hidden answers are included in delivery, preserved routing snapshots across edits, and removed legacy public form-table reads. The production migration was validated under rollback, then applied and recorded. All 113 business location IDs remain empty; all three existing forms remain drafts; no leads or GHL contacts were created. The retry secret was configured in Vercel Production and GitHub Actions, and the public form flag was prepared for deployment. Actual release, endpoint checks and activation status are recorded on DEV-213. Live GHL consent and contact verification remain deferred until the user supplies configuration and business mappings.
