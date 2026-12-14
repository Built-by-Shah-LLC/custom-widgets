# DEV-77–80: form delivery, authentication and cleanup

Delivery date: 2026-12-14. Jira project: BBS Software Support, label `bbs-widgets-software`.

## What changed

- **DEV-77:** Form submissions already use Next.js `after()` to await optional webhook/email work; DEV-213 also added transactional Supabase persistence and durable GHL delivery. Added direct submission-route regression coverage for stale schema, unknown answers, honeypot dropping, conditional required fields, hidden-answer exclusion, notification completion/failures and disabled optional deliveries. Existing coverage verifies storage failure, destination ownership and idempotent replay. Optional webhook/email notifications remain best effort; durable retries apply to GHL.
- **DEV-78:** Renamed the deprecated `middleware.ts` entry point to Next.js `proxy.ts`. An explicit route/method policy delegates authentication to 33 existing protected handlers, each using `requireAdmin()`. No role headers or cached user objects are trusted. Unknown paths/methods and protected pages retain proxy authentication. Delegated API responses are private/no-store. Refreshed cookies and Supabase cache headers now survive login redirects and denial responses.
- **DEV-79:** Removed a duplicate Google Fonts stylesheet already imported by `globals.css`. Documented four intentional native-image lint exceptions at their use sites: these components also run inside standalone Preact embeds, without the Next.js image runtime. Enabled TypeScript unused-local/parameter checking for future builds. The original controlled seconds-input and retry-button-hover issues were already fixed on main.
- **DEV-80:** Confirmed existing implementation in commit `b260c43`: shared editor tab definitions, focused review/business API helpers, and the shared review embed data hook. Retained renderer-specific editor state. Existing editor, API helper and bootstrap/lazy-loading regression tests exercise the shared implementation; no second abstraction was added.

## Authentication contract

`src/lib/admin-route-policy.ts` lists only handlers that independently call `requireAdmin()`. Add a method there only after its handler enforces authorization before database or provider access. The route-matrix test invokes actual handlers with anonymous and non-admin sessions and spoofed role headers, verifies 401/403, one auth check, and zero database access. HEAD follows its GET handler. Public embed requests keep their existing origin and feature gates; provider webhooks and the queue worker retain their own authentication.

`npm run test:e2e:auth` requires an existing production build. It starts Next.js and a synthetic local Supabase Auth server, counts Auth requests, and exercises real SSR cookies through proxy and route handlers. It checks normal/expired sessions, cookie persistence on the next request, login redirects, HEAD, role spoofing and fallback guards. It does not use production credentials or call GHL.

## Verification

- `npm run lint`: no errors or warnings.
- `npm run test`: 339 unit tests passed, one opt-in test skipped; local credential-dependent embed harness skipped; 10 GHL UI browser tests passed.
- Production build: passed with strict unused checks and dummy build credentials.
- Form browser suite: four tests passed at desktop and 390px, covering the actual lazy embed, validation, stable retry IDs and delivery settings. Screenshots inspected for layout and overflow.
- Loader browser suite: 17 tests passed, including preview/full-review loading, request deduplication, repeated bundles, lifecycle cleanup, carousel interaction and media URLs.
- Final targeted auth/form rerun: 18 tests passed. Running-production-build auth smoke passed, including exactly one Auth user request per protected API call and one refresh for an expired session.

## Release and rollback

Deploy through the normal main-branch Vercel build to `builtbyshahwidgets.com`. No database migration, new secret, package upgrade, business routing change or form publication is required. After deployment, verify the production alias, anonymous/non-admin/admin access, refreshed session cookies, the real editor, public assets and unpublished form gates. Record the PR, deployment and live results on DEV-77, DEV-78, DEV-79 and DEV-80.

Rollback by reverting this release commit and redeploying the previous production build. This restores the previous middleware convention and duplicated API auth checks without changing stored submissions or routing.

Live GHL lead delivery remains dependent on the separately deferred agency credentials/authorization and business sub-account/custom-field mappings. This cleanup does not activate forms or substitute test locations for those settings.
