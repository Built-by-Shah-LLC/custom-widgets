# DEV-202 release record

## Phase A

- PR #20 merged at 2026-11-29 04:22:53 UTC (09:22:53 Asia/Karachi). The `custom-widgets` Vercel production deployment succeeded.
- The bootstrap validator accepts optional `reviewsComplete: false`. Badges with partial data request `/reviews` once on pointer entry, focus, or open. Preview reviews remain visible while loading and after a failed request.
- Production `data.js` payloads were unchanged in this release. All three script URLs (`/widget.js`, `/api/embeds/widget.js`, and historical hashed aliases) returned the new bundle with `Cache-Control: public, max-age=0, must-revalidate` and age 0 on verification.
- Full lint passed with five pre-existing warnings. Unit suite: 186 passed, one skipped. Loader E2E: four passed. Webpack production build passed. The local E2E harness was skipped by its environment guard.
- Registered-site audit after deployment: 83 allowed domains, 76 reachable `/main` pages, 75 with widget embeds, and zero failed bootstrap requests across 673 references (including duplicate placements). The seven unavailable `/main` pages and one reachable page without embeds were pre-existing.
- Representative live badge baseline on `online.garysautocollisioncenter.com/main`: 40 reviews sent for a 10-review drawer page; `data.js` was 23,377 raw bytes, 8,494 gzip bytes, and 7,236 brotli bytes. The exact sample is in `DEV-202-before.json`.

## Phase B gate

Do not enable the smaller badge payload before **2026-11-30 04:22:53 UTC (09:22:53 Asia/Karachi)**. Before enabling it, confirm all script aliases serve Phase A and their CDN caches have been refreshed. `DEV_202_BADGE_PREVIEW_ENABLED` defaults off.

After Phase B deployment, record raw, gzip, and brotli `data.js` sizes before and after for representative badges; verify carousel output is unchanged; rerun the registered-site audit and live desktop/mobile badge rendering. To roll back, disable the flag and redeploy; the Phase A client remains compatible with full payloads.

## Phase B production result

- PR #21 merged as `a9e54be` at 2026-12-01 07:23:15 UTC (12:23:15 Asia/Karachi), more than 51 hours after Phase A. The `custom-widgets` production deployment succeeded. The Production-only Vercel config variable `DEV_202_BADGE_PREVIEW_ENABLED=true` was saved before the merge; the deployment incorporated it.
- Immediately before release, `/widget.js`, `/api/embeds/widget.js`, and a historical hashed alias had identical SHA-256 hashes, contained the Phase A `reviewsComplete` support, and served `Cache-Control: public, max-age=0, must-revalidate`.
- The representative live badge now sends 10 of 40 displayed reviews with `reviewsComplete: false`; `/reviews` returns all 40 and its first 10 are identical to the preview. The business total review count remains 68.
- Its `data.js` size went from **23,377 to 10,438 raw bytes (55% less)**, **8,494 to 4,113 gzip bytes (52% less)**, and **7,236 to 3,489 brotli bytes (52% less)**. The production measurements are in `DEV-202-before.json` and `DEV-202-after.json`.
- A carousel still sends all 40 reviews without the partial marker. Sampled before/after widget payloads were also unchanged in the flag-on local production build.
- The post-release registered-site audit again found 83 allowed domains, 76 reachable `/main` pages, 75 with embeds, 375 distinct widget bootstraps, and **zero failed bootstrap responses**. The seven 404 pages and one page without embeds were already present before both releases.
- On a live registered client page, Playwright rendered all nine widget placements at 1280px and 390px. At each width, opening the badge triggered one successful `/reviews` request; the drawer showed reviews beyond the initial ten after “Load More.” The pre-DEV-202 bundle fixture also passed its preview and total-count compatibility test.
- Rollback: set the Production variable to `false` and deploy again. Phase A and older bundles accept the full review payload, and carousel behavior is unaffected.
