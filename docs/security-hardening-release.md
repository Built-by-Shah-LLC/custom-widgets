# Security hardening release

Tickets: DEV-192, DEV-193, DEV-194, DEV-195, DEV-198; authorization prerequisite DEV-190.

## Rollout

Promote the existing authorized admin before deploying role checks. Apply the additive widget-images bucket limits migration (4 MiB, raster MIME types only). Existing stored objects remain readable. Forms remain behind FORM_WIDGETS_ENABLED; this release does not enable forms.

The webhook sender validates DNS on save and on delivery, pins the checked address during HTTPS connection, rejects redirects and has a five-second connection/delivery deadline. Next after() awaits deliveries but is not a durable retry queue; provider failures still need operational follow-up. Regex validation deliberately permits a conservative subset (no groups, alternatives, backreferences, counted repetition, or multiple variable quantifiers). Existing unsafe patterns fail validation instead of executing.

## WAF

One IP-based fixed-window rule: 300 requests / 60 seconds, action rate_limit (429), matching /api/v1/alerts, /api/v1/widget-timing, /api/v1/review-images and /api/forms/*. Scripts and public widget data are excluded. The generous shared threshold accommodates image bursts and shared visitor IPs; application alert/form limits remain tighter. The current project is on the company Pro team, superseding the ticket's Hobby assumption. Review telemetry after release and tune using observed legitimate traffic.

## Rollback

Previous production deployment: https://custom-widgets-ef63awiuy-built-by-shah-llc.vercel.app (dpl_5a64zzQZLSeGyt1G9BsKRbwNWSpV). Revert the code deployment if serving regresses; disable the WAF rule independently if needed. Bucket upload limits may be restored from the pre-release snapshot; do not delete objects. Admin promotion is compatible with the previous release. CSVs remain locally available and in historical Git commits; no history rewrite was performed.

## Verification before production

- Production-mode local build passed; lint passed with five existing font/image warnings.
- Full unit suite: 209 passed, one skipped; additional form delivery/image-proxy checks: 18 passed.
- Loader: all 16 tests passed at desktop/mobile sizes. Database-backed local browser test skipped without isolated E2E credentials.
- Preview: admin authentication; temporary create/update/delete for badge, carousel, before/after and form; protected fields and malformed IDs rejected; five fixture widget bootstraps served successfully. Temporary records cleaned up.
- Live fixture through preview backend: five widgets mounted at 1280 and 390 pixels, carousel navigation worked, slider images loaded, zero page errors. Screenshots inspected.
- WAF preview test: 290 requests rejected by origin admission and 35 rejected with HTTP 429; no email deliveries triggered.
- Existing admin account promoted and verified. Storage bucket limit and allowed MIME types verified after migration. Previous limits were null/null.
- Public signup remains enabled: the dashboard requires login and the user explicitly requested proceeding without dashboard access. Role checks reject all accounts without administrator-controlled app_metadata.role. DEV-190 must remain open for the signup setting follow-up.
