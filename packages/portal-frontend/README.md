# Admin Portal frontend

Static-HTML-first frontend for the Admin Portal, built on the decisions worked out in a scratch
conversation before this package existed (Preact as a React-shaped but much lighter component
model, static-render by default, selective client-side "islands" only where something needs to be
reactive). See the architecture rationale inline in `build.ts` and `src/client.ts` if you want the
short version, or the original conversation for the full back-and-forth.

## How it fits together

```
src/
  api/            Typed stub client — one module per docs/portal/openapi.yml tag (organisations,
                  users, permissions, certificates, stats, audit) plus session.ts for GET /v1/me.
                  Every exported function's name and signature matches its operationId in the spec.
                  No network call is made yet (see "Stub, not real, API client" below).
  layout/
    Template.tsx  The page shell every page renders inside: GOV.UK header + org switcher/user menu,
                  service navigation, phase banner, footer. Built on the real govuk-frontend
                  components, not the FigCraft wireframes' own hand-rolled CSS approximation of them.
  components/     Reusable wrappers around real govuk-frontend components (Button, Tag, Table,
                  SummaryList, Pagination, NotificationBanner) plus Island.tsx (the hydration
                  marker) and statusTags.ts (the one place that maps this service's domain statuses
                  — UserStatus, OrganisationStatus, Role, CertificateStatus — to a tag colour).
  pages/          One file per route, each a default-exported Preact component with no props.
                  build.ts renders each to its own .html file. Currently just users.tsx (2b in the
                  wireframes) as a worked example — the rest of the 44 wireframe screens aren't
                  built yet, this establishes the pattern to repeat.
  islands/        The reactive pieces pages opt into via <Island>. Currently just UserSearch.tsx
                  (the Users list's filter form + results table + pagination).
  client.ts       Browser entry point: starts govuk-frontend's own component JS, then hydrates any
                  islands present on the current page.
  styles/
    portal.css    The admin-portal-specific additions on top of govuk-frontend.min.css (org
                  switcher, page header layout, filter row) — deliberately small; almost
                  everything else is stock govuk-frontend classes.
```

## Building

```sh
pnpm --filter @gds-uns/portal-frontend build
```

Renders every `src/pages/**/*.tsx` to `dist/portal-frontend/**/*.html`, bundles `src/client.ts` (code-split per island), and copies `govuk-frontend`'s CSS/fonts/images alongside.

## Visual regression testing

```sh
pnpm --filter @gds-uns/portal-frontend test:visual          # build, then diff every built page against its baseline
pnpm --filter @gds-uns/portal-frontend test:visual:update   # same, but overwrite the baselines
```

`tests/visual/pages.spec.ts` walks every `dist/portal-frontend/**/*.html` the build produces (no
hardcoded page list — a new `src/pages/*.tsx` is covered automatically next time baselines are
updated) and takes a full-page Chromium screenshot of each, compared via Playwright's
`toHaveScreenshot` against the PNGs committed in `tests/visual/__screenshots__`. `playwright.config.ts`'s
`webServer` runs `tests/visual/serve.ts`, a ~30-line static file server over the build output — no
extra dependency needed just to host already-static files.

After an intentional visual change, run `test:visual:update`, look at the new PNGs (or the diff
image Playwright writes on a failing run) before committing them — the baseline is only as good as
the review it got.

Verified end-to-end this session in an isolated scratch copy (same constraint as above — real
`pnpm install` is blocked, so this ran against a standalone `npm install`): baseline capture,
a clean second run, and a deliberately broken page (inverted CSS filter) correctly failing with an
expected/actual/diff triplet. First-run baselines were captured on Linux/Chromium and copied into
`tests/visual/__screenshots__` from there.

**Caveat:** screenshot baselines are sensitive to the OS/font-rendering environment they were
captured on. If CI starts flagging diffs that look like antialiasing noise rather than a real
visual change, regenerate baselines in the same environment CI uses (e.g. the official
`mcr.microsoft.com/playwright` Docker image) rather than loosening `maxDiffPixelRatio` in
`playwright.config.ts`.

## Known gaps / not done yet

- **Only one page.** `users.tsx` establishes the pattern (Template + reusable components + one
  Island); the other 43 wireframe screens aren't built. Repeat the pattern per screen.
- **No signed-in user in the static shell.** `Template`'s header can show the current user's name
  and role tag, but `src/api/session.ts`'s `getCurrentUser` is async (it simulates latency like
  every other stub call) and `build.ts` renders pages synchronously — there's no async
  data-loading contract for pages yet. `users.tsx` renders `Template` without `currentUser` for now.
- **Pagination icons are text, not the real SVG chevrons.** `Pagination.tsx` uses "‹ Previous" /
  "Next ›" rather than govuk-frontend's decorative arrow icons, which weren't reproduced from
  memory with confidence. Swap in the real SVGs from the design system's own markup.
- **No component/unit tests yet.** There's visual regression coverage (see above) but not the
  repo's own convention (see `CLAUDE.md`) of testing each component against `govuk-frontend`'s
  shipped `fixtures.json`, comparing rendered markup against the reference HTML — that scaffolding
  doesn't exist here yet.
- **ESLint isn't configured for JSX/Preact.** This is the first JSX in the repo; `eslint.config.ts`
  at the root almost certainly needs a JSX-aware parser config added before `pnpm run lint` will
  pass on this package.
- **Hosting, the real Cognito code-exchange, and anything needing genuinely live data** are called
  out as open questions in the original conversation and still apply — see `docs/portal/openapi.yml`'s
  own top-level description for the related API-side assumptions (pagination convention, the
  `adminAuthorizerSchema` this stub assumes exists, etc.).
