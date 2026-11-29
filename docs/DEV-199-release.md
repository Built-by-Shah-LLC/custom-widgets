# DEV-199 release evidence

## Scope and safety

The existing `cached_reviews` column remains intact. Public reads use `displayed_reviews` when present and compute from `cached_reviews` when null. A rollback can revert the reader deployment without reverting the additive column.

## Database and preview

- Production had 255 review widgets and no `displayed_reviews` column before migration.
- The nullable JSONB column was added on 29 November 2026. The pre-existing application continued serving `cached_reviews`.
- Dry-run backfill counted 255 rows; the production backfill updated 255 rows.
- Full post-backfill verification recomputed all 255 widgets from `cached_reviews`: zero mismatches and zero null displayed selections.
- Ten large sampled rows had 2,520,487 bytes of `cached_reviews` JSON and 347,367 bytes of displayed review JSON, an 86% reduction. Deep comparison after backfill matched the legacy selection for all ten.
- Warm Supabase REST sample, ten reads from this machine: cached read median 702 ms; displayed read median 261 ms. This includes client network time and is not a Vercel function duration measurement.
- Production `data.js` baseline, ten large-widget uncached requests from this machine before code deployment: median 1,406 ms, maximum 1,790 ms, 376,916 total response bytes. All ten reported Vercel `MISS`. Per-widget hashes and durations are in `DEV-199-before.json`.
- Production `data.js` follow-up, the same ten widget IDs and uncached requests after deployment: median 719 ms, maximum 2,318 ms, 376,916 total response bytes. All ten reported Vercel `MISS`; nine requests were faster. Each response had exactly the same SHA-256 hash and byte length as before. Per-widget results are in `DEV-199-after.json`. The median end-to-end reduction was 49%; the single slower request shows that individual network timings vary.
- Vercel production observability for `/api/embeds/widget/[id]/data.js`: before release, 29 November 08:20–08:34 Asia/Karachi, 392 invocations, P75 duration 703 ms, 0% errors; after release, 08:36–08:43, 435 invocations, P75 duration 198 ms, 0% errors. The P75 duration reduction was 72%. These are route-level traffic windows, not a controlled per-widget sample.
- Authenticated Vercel preview matched production review lists, business counts, and configuration for one badge and one carousel.
- The latest preview deployment's resource view places `/api/embeds/widget/[id]/data.js` in `HND1`.

## Registered-site baseline

The settings allowlist contained 83 syntactically valid domains. Before application deployment, 76 `/main` pages returned 200 and 75 contained a Built by Shah widget embed reference. Those pages contained 375 widget embed references; all 375 corresponding production `data.js` requests returned bootstrap JavaScript with the page's Referer. Seven `/main` pages returned 404; `robsautobodymesa.com/main` returned 200 without an embed. These eight were pre-existing baseline findings.

The same post-deployment audit returned 83 valid domains, 76 reachable `/main` pages, 75 pages with embeds, 375 embed references, and zero failed `data.js` requests. A Playwright render check on `online.garysautocollisioncenter.com/main` loaded all nine widget placements at desktop width 1280 and mobile width 390; its five distinct `data.js` requests returned 200 in both runs.

## Region

Supabase uses `ap-northeast-1` (Tokyo). The `custom-widgets` Vercel project was configured for `iad1` (Washington). Its Function Regions setting was changed to `hnd1` (Tokyo) on 29 November 2026. The preview deployment resource view and production Vercel observability both confirmed `HND1` after deployment. Static assets remain CDN served. The optional single-bootstrap RPC was unnecessary given the measured improvement and adds deployment and access-control complexity.

## Required release checks

- [x] Confirm new preview deployment and function region.
- [x] Compare preview output against production for representative badge and carousel widgets.
- [x] Merge PR #18 (`04c432e`) and confirm the `custom-widgets` production deployment succeeded.
- [x] Render a live registered `/main` page in Playwright at desktop and mobile sizes. The repository's demo canary is stale: its three IDs return 404 because those widget records no longer exist. The canary command also uses POSIX environment assignment, which does not run in PowerShell. The live registered-site check supplies production rendering evidence for this release.
- [x] Recheck all 75 previously embedded, reachable registered `/main` pages and their 375 widget bootstraps.
- [x] Record Vercel route duration and uncached request timing before and after release.
