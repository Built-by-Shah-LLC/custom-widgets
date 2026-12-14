# DEV-214: mobile widget editors

The shared editor previously placed a fixed 420px settings panel beside a 72px section rail and the application sidebar. Phone users could not reach the right side of settings or the save button.

Below 1024px, all four editors now use horizontal section navigation and an Edit/Preview switch. Settings fill the available width, with a scrollable body and a separate save footer. Dynamic viewport height accommodates browser chrome; the footer respects bottom safe-area insets. Desktop retains side-by-side editing. Settings and previews stay mounted when switching views, preserving edits and preview state.

The view controls have explicit names, pressed state and panel relationships, with 44px view/save targets. Mobile editor text controls use 16px text to avoid native input-focus zoom. Preview wrappers use responsive padding and scrolling for tall content. Mobile carousels render at their responsive size instead of shrinking an entire desktop layout; desktop retains its scaled preview.

Interaction testing also found that the React form preview's controlled checkbox/radio inputs could revert selections when reading input events. Using change events fixes React previews and remains compatible with the Preact embed. Structural form edits still intentionally reset the preview, as before; simply switching views does not.

## Verification

- Lint: clean. Production build: passed with strict TypeScript unused checks.
- Baseline: 339 unit tests passed, one opt-in test skipped; credential-dependent local harness skipped; 10 GHL UI browser checks passed.
- `npm run test:e2e:editors`: 17 browser checks covering every editor and section at 320px, 390px, 844x390 landscape and 1440px; control bounds, reachable save, actual save payload, keyboard view switching, preview readability, state preservation and a short viewport.
- Final focused editor unit rerun: 10 tests passed. Extended form preview state/radio browser check passed.
- Form embed browser checks: four existing delivery/settings flows plus two new checkbox/radio selection and submission checks passed, across desktop/mobile.
- Screenshots inspected for mobile settings, mobile carousel preview and desktop composition. Browser viewport tests do not substitute for physical-device keyboard testing.

## Release and rollback

User authorized production shipping and Jira documentation. Deploy through main to `builtbyshahwidgets.com`. No database migration, credentials or routing configuration changes. Verify all four live editor types at phone widths, plus temporary unpublished form edit/preview/save/reload and cleanup. Record PR, deployment and live results on DEV-214 and update the previous follow-up on DEV-72.

Rollback: revert this release and redeploy the prior build. No data rollback is needed. Existing business GHL setup and form publication settings are unaffected.
