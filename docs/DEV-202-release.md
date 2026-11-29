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
