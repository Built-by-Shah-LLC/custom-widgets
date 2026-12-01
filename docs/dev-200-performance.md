# DEV-200 verification — 2026-12-01

The carousel now renders review cards for its active page and adjacent pages.
Empty page wrappers preserve the track geometry. Review filtering, sorting,
limits, business metrics and payloads are unchanged. Mobile embeds initialize
their viewport before the first render; Next editor previews retain their
hydration-safe initial state.

Height retains the maximum encountered for a layout. Visiting a taller page
can grow it, but revisiting short pages does not shrink it. Window resize,
configuration or review changes reset the baseline. Adjacent moves animate;
distant dot jumps and wraparound switch directly. Offscreen pages are inert
and hidden from assistive technology. ResizeObserver watches only rendered
pages, using supplied sizes instead of rereading the entire carousel.

## Benchmark

`scripts/measure-carousel.mjs` loads a synthetic `/e2e/harness` with 40 reviews,
five desktop cards per page and one mobile card. Each result is the median of
nine fresh Chromium pages on the same machine. The baseline is main at
`c2823a7`; measurements use the built production IIFE, no database or network
payload fetch. CDP timeline traces and screenshots are saved alongside JSON.
The frame measure starts at script execution and ends after the mounted
carousel's next paint opportunity; it is not an end-user page-load SLA.

| Metric | Desktop before → after | Mobile before → after |
| --- | --- | --- |
| Mounted elements | 1,165 → 325 (72.1% fewer) | 1,189 → 125 (89.5% fewer) |
| SVG elements | 287 → 77 | 287 → 21 |
| Time to rendered frame | 120.1 → 108.9 ms | 199.5 → 74.5 ms |
| Script duration | 52.58 → 41.82 ms | 61.63 → 27.97 ms |
| Layout duration | 45.65 → 53.45 ms | 91.15 → 38.69 ms |

Timing varies with machine load (desktop layout time alone increased in this
sample); the deterministic DOM target of at least 50% reduction passes at both
sizes. Initial cards: desktop 40 → 10, mobile 40 → 2. Middle pages mount at most
15 desktop or three mobile cards, and all 40 reviews remain navigable.
The final bundle is 76,822 bytes raw / 22,619 Brotli locally, versus 76,203 /
22,405 before. The compressed budget stays 23,000 bytes; the raw limit is 77,000.

## Verification and review

- Lint: no errors; five existing warnings.
- Unit suite: 196 passed, one existing skip. Credential-dependent local E2E
  remains skipped; synthetic loader fixtures do not need database credentials.
- Loader coverage: 15 tests passed, followed by all six carousel tests after
  adding the first-render mobile assertion (16 unique loader tests total).
- Production build passed with synthetic build environment values. The first
  local attempt rejected a dependency junction; dependencies were installed
  directly in the isolated worktree and the normal build succeeded.
- Carousel coverage: all 40 review IDs/texts, arrows, dots, wraparound, autoplay,
  responsive clamping, increasing/stable height, photo dialog, empty/single
  review states, accessibility of offscreen controls, and mobile initial render.
- Candidate bundle tested against 75 registered live client pages with widgets:
  all mounts and sampled carousel review IDs/texts matched public bootstrap data.
  One older-script URL needed a broader test interception pattern; the site
  then passed complete desktop/mobile navigation. This was a test harness issue.
- Auto Worx and International Auto Collision Michigan: all 40 reviews traversed
  at desktop and mobile sizes. Auto Worx Before/After images decoded correctly,
  all three sliders dragged to 80%, and there was no horizontal overflow.
- Desktop/mobile synthetic and live-client screenshots inspected.
- Canary preview: both desktop/mobile tests passed with real public payloads.
  Its previously deployed IDs returned 404. The fixture now uses current Auto
  Worx IDs and keeps one parser-blocking bootstrap alongside async scripts.
- Review found no unresolved product issues. Read-only canary execution now
  has a portable runner and requires an explicit URL plus an opt-in for the
  dedicated live fixture. Unit tests verify app-host and mutation guards remain.

## Release

Deploy the application through the normal main-branch Vercel integration and
deploy `embed-site` separately. New snippets/SOP/canary include preconnect
without crossorigin; existing client snippets need no edits. DEV-204/205/207
already completed the image upload, deferred loading and migration scope.
No database/configuration migration is needed for this release.

After release, run the canary without `E2E_CANARY_LOCAL_PREVIEW`, run
`scripts/audit-carousel-pages.ts` without bundle substitution, and recheck all
registered data.js references. Record final deployment and audit evidence in
DEV-200. Rollback: restore the preceding Vercel application deployment or
revert the release merge; the static canary has an independent deployment.

Known registry exclusions: robsautobodymesa.com has no embeds; six registered
client /main pages already return 404; the standalone canary has a root page,
not /main. These are not counted as verified functioning client pages.

## Production release evidence

- PR #26 merged as `c7e8ae7e687b48a57eeeefc810750c4de531e456`.
- Application deployment `dpl_55fNmZLYbuevnqKRRErhGuZ17Api` is Ready and
  serves `builtbyshahwidgets.com`. Both stable bundle URLs returned 200 with
  the new renderer (76,808 bytes on Linux). SHA-256:
  `c317d4a21e94ab0567e78b8f2e20a8829d8e6162a9db2695b0ac74c2dc7e943c`.
- Static canary deployment `dpl_kXsUotfnZmuV87QQ4LyoAttEGcvm` is Ready at
  `embed-site-seven.vercel.app`. The actual deployed desktop/mobile canary
  suite passed both tests without any local substitution.
- Registered-page data audit: 83 domains, 76 reachable /main pages, 75 pages
  with embeds, 375 widget references, zero failed data.js responses.
- Live desktop/mobile Before/After checks: all six images decoded correctly,
  all three sliders moved to 80%, no horizontal overflow.
- Complete carousel data/navigation checks passed on Auto Worx, International
  Auto Collision Michigan, Custom Collision Arleta, Automotive 7, Art City,
  and Relux at desktop/mobile sizes. Auto-playing clients are checked against
  their current page rather than assuming the timer cannot fire during a click.
- Parallel browser audits exposed test timing assumptions around live autoplay
  and GHL's `wow animate__zoomIn` reveal sections. Audit helpers now read the
  index/cards atomically, allow autoplay to advance, and scroll through host
  reveal sections normally. These follow-up changes affect verification only;
  no additional widget-runtime change was required. Final audit receipts and
  any verification-only deployment are recorded in Jira.

Application rollback target before DEV-200:
`dpl_F1f73LwPXpx8MeAbEaSqM3V53Bzy` (PR #25 / DEV-205). Canary rollback is
independent; the prior fixture had deleted widget IDs and is not preferred.
