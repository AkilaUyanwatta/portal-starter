# Starter App

A website with a staff back office. Monorepo. Read this file before adding components or endpoints: reuse what
exists.

The platform is in place (staff sign-in with two-step login, roles, users, audit log, uploads, object storage, email,
languages and right-to-left, analytics, site images, notices, tests). The project's own features are built on top.

Run both servers: `./start.command` (double-click on macOS), one Terminal window per workspace.
Stop them: `./stop.command`, which stops this repo's Astro dev server and API and leaves anything else on those ports alone.

## White label

Each deployment sets its own brand. Nothing else in the code names a client.
- Frontend: `frontend/src/data/site.ts` (name, tagline, description, `STORAGE_PREFIX`, font href, nav) and the colour,
  font and radius tokens in `frontend/src/styles/global.css`. The hero image is `src/assets/images/hero.jpg`, and
  staff can replace it at `/admin/global-images` without a rebuild.
- Backend: `PORTAL_NAME` (emails) and `PORTAL_TIMEZONE` (the day analytics files a view under) in `backend/.env`.
- Test report: `test-report/src/brand.js`.

## Structure

```text
start.command      starts frontend + backend
stop.command       stops them again
docker-compose.yml local S3 compatible object storage for dev
e2e/               Playwright browser tests: own servers, own database, see "End-to-end tests"
test-report/       runs every suite, writes a Markdown + Word report, see "Test report"
docs/ui-hints/     wireframes or mockups, one file per screen, index in its README
frontend/          Astro + Tailwind site, fully static (no adapter, no server)
  src/pages/       file-based routes, admin/ included
  src/layouts/     page shells
  src/components/  shared markup, images/ and admin/ included
  src/lib/         auth (session, inactivity sign-out), seo (structured data), i18n (languages, see "Languages"),
                   images, global-images, users, notices, analytics, search (net.ts: slow-network helpers),
                   admin (ui.ts: DOM helpers shared by staff pages)
  src/data/        site config (brand) + image manifest
  src/assets/      source images, never shipped as is
  src/styles/      global.css (Tailwind entry + theme tokens)
  scripts/         build-images.mjs generates the width variants
  public/          static assets, plus generated _img/
backend/           Express API (ESM, Node >=22.12) + MongoDB via Mongoose
  src/app.js       createApp(deps): middleware + route wiring
  src/server.js    env, db connection, wiring, graceful shutdown
  src/config/      env.js (validated at boot)
  src/db/          connection, models, repositories, domain errors; analytics/ the analytics database's models
  src/routes/      route modules
  src/services/    passwords, tokens, access rules, accounts and their emails, users, admin users, activity,
                   audit log, global images, notices, analytics, collect, sitemap, seeding, validation, slugs
  src/middleware/  requireAuth, staff (requireAbility, staffRequest, requireTrustedOrigin), cors, rateLimit, compress,
                   audit, language (?lang)
  src/lib/email/   mail behind one interface (SES, or a console transport)
  src/lib/images/  generic image pipeline (process, store, upload)
  src/lib/uploads/ reads one file out of a multipart body, size-capped
  src/lib/documents/ the PDF check (header and trailer bytes, never the declared type)
  src/lib/notices/ registry of the texts administrators edit (key, label, limit, default text)
  src/lib/search/  search words, normalised, letters in any script
  src/lib/analytics/ what may be counted, visitor hashing and devices, the country lookup
  src/lib/i18n/    translations: storage shape, reading in a language, the editor view and input
  src/lib/markdown/  Markdown in, safe HTML out (markdown-it, html off, pool-only images)
  src/lib/storage/ object storage behind one interface (R2 over S3)
  src/lib/global-images/  slot registry, the only place a slot is defined
  seeds/data.js    reference data + dev data (shared with the tests)
  scripts/         db:seed, db:indexes (analytics database too), geoip:update
  data/geoip/      the country database for analytics (downloaded, git-ignored)
  test/            unit tests (node --test)
```

## End-to-end tests

`cd e2e && npm install && npm run install:browsers && npm test`, covering sign-in and recovery, two-step login (codes,
backup codes, setting it up when required, the account page, an administrator's reset, the policy), signing out after
inactivity (on a fake clock), the back-office shell (sidebar per role, access refused with a notice, badges, account
menu, staff search, phone width, right-to-left), robots.txt, the sitemap and structured data, languages (the selector,
translated text and right-to-left, the languages and translations admin), invitations, user administration (roles,
filters, the self-change and last-administrator rules), the activity log and analytics (what the tracker sends, and the
dashboard reading counts made in the test itself, into the test API's own `_e2e` analytics database). Needs MongoDB on
localhost:27017 (`E2E_MONGODB_URI` overrides the default).
Tests that store or download a file should be tagged `@uploads`; they need the S3 emulator (`docker compose up -d`;
`E2E_STORAGE_ENDPOINT` overrides its address); without it they skip themselves, with the reason. `E2E_CHROMIUM_PATH`
points Playwright at a preinstalled Chromium when its own build is missing. Google Fonts requests are answered with an
empty stylesheet (`support/fixtures.js`), so no request leaves the machine.

It boots its own API (port 4011) against a throwaway database (`starter_app_e2e`, dropped and rebuilt on every
run, and refused unless its name ends in `_e2e`), and serves a fresh production build of the site (port 4331), never
your dev servers or dev data. The dev seed data in `backend/seeds/data.js` is what it signs in as (`TEST_ADMIN`,
`TEST_EDITOR`, `TEST_VIEWER`, ... as the `admin`, `editor` and `viewer` fixtures). Every test that changes a person
makes its own, so tests run in parallel and in any order. The few that must change something for
everyone (the two-step policy, the last-administrator rule) are in `tests/site-wide.exclusive.spec.js`, which the
`exclusive` project runs alone, after the rest, putting back what it changed.

The API runs with the console mail transport and the launcher copies its output to a file: that file is the "inbox"
the tests read invitation and reset links from. Sessions come from the API's own sign-in and are placed in
`localStorage` in exactly the shape the sign-in form stores; only `auth.spec.js` and `two-step.spec.js` type into the
form. Authenticator codes are computed from the secret with the backend's own TOTP code (`support/two-step.js`); a code
is never accepted twice, so the helpers hand out each 30 s step once and wait for the next when needed. Rate limits are
real: each test presents its own `X-Forwarded-For` (the API runs with `TRUST_PROXY=1`), so it is its own caller.

## Test report

`cd test-report && npm install && npm run report` runs the e2e suite, the backend unit tests and the integration
tests (when `MONGODB_TEST_URI` is set in `test-report/.env`, template in `.env.example`), then writes
`reports/test-report-<date>.md`, `.docx` and `.pdf` plus `reports/latest.*`. A suite whose prerequisites are missing is
reported "not run" with the reason. `npm run report:backend` skips the browser tests. Exits 1 on any failure.
Plain-language names for test files live in `src/areas.js`.

## Frontend

Dev: `cd frontend && npm run dev` (port 4321)
Build: `npm run build` → `dist/`, static files only. Any static host serves it.

Env (`.env`, template in `.env.example`)
- `PUBLIC_API_BASE_URL`: backend base URL
- `SITE_URL`: where the site is served from (canonical url and `og:url`; localhost without it)
- `PUBLIC_SITE_PASSWORD_HASH`: preview lock while the project is in progress, the SHA-256 of a password from
  `npm run site-password -- "<password>"`; empty for an open site. Every page shows only a password form until the
  browser has entered it (`localStorage["<STORAGE_PREFIX>.site-access"]`), robots.txt disallows everything and pages
  carry `noindex`. A courtesy lock, not access control: the built files and the API stay public

Pages
- `/`: home: Hero, CallToAction
- `[slug].astro`: one placeholder page per `NAV_ITEMS` entry with no page of its own, so no nav link 404s.
  Adding the real `src/pages/<slug>.astro` replaces it
- `/login`: staff sign-in, then the two-step code (or a backup code), or two-step setup when it is required and not
  yet on; stores the session in `localStorage["<STORAGE_PREFIX>.auth"]` and goes to `/admin`. Also "Forgot your
  password?", and says why when an inactivity sign-out sent the person here (`?ended=idle`)
- `/set-password`: where an invitation or reset link lands (`?token=`); then the same two-step steps as sign-in
- `/robots.txt`: keeps `/admin/`, `/login` and `/set-password` out, names the API's `GET /sitemap.xml`
Every `/admin` page uses `AdminLayout` and needs one ability (in brackets; `lib/auth/roles.ts`):
- `/admin`: Dashboard: welcome and shortcut cards for what your role can do; `?denied=1` notice (any staff)
- `/admin/account`: your role and two-step login: turn on (QR code), new backup codes, turn off when not required
- `/admin/global-images`: replace the image in each slot, or reset it to the default (settings.manage)
- `/admin/notices`: edit the public notices (the `privacy` notice), mark them reviewed by legal (settings.manage)
- `/admin/users`, `/admin/user?id=<id>`: staff: invite with a role, filter by role and two-step, change role, status,
  end date, two-step required, reset two-step, re-send links, delete, their activity (users.manage)
- `/admin/two-step`: the two-step policy: everyone, or only the people marked required (settings.manage)
- `/admin/activity`: the audit log, everyone's (reports.read)
- `/admin/analytics`: whole-site visitor counts with charts (reports.read)
  (`?range=7d|30d|90d|12m`). Chart.js is loaded by this page alone; every chart has "Show as table"
- `/admin/languages`: add, edit, enable and order languages (English stays on and left-to-right)
- `/admin/translations?lang=<code>`: translate every UI key, filtered by Missing / Needs updating

Layouts
- `AdminLayout` (`title`, `titleKey`, `section`, `ability`): the back-office shell: access check before
  paint (signed out → /login, without the ability → /admin/?denied=1), sidebar of the sections the role can use
  (`components/admin/shell/nav.ts`), top bar with languages, role and two-step badges, account menu.
  `data-roles="admin editor"` hides an element from other roles (`rolesWith(ability)`)
- `BaseLayout`: html shell: an inline head script that sets `lang`, `dir` and the language font from the cache before
  paint, head/meta (`titleKey` translates the tab title), fonts, skip link, `header`/`footer` slots, optional `structuredData`,
  scroll-reveal script, global-image swap script, and the inactivity sign-out (`lib/auth/idle.ts`'s `watchSession`)

Components
- `Header`: public pages only: language selector, wordmark, primary nav (`active` marks the current page), login /
  signed-in name + Admin + log out
- `LanguageSelector`: the language buttons (a list above four languages), shared by Header and the staff top bar
- `admin/shell/Sidebar`, `TopBar`, `AccountMenu`: the pieces of `AdminLayout`
- `auth/TwoStep`, `auth/CodeInput`: the two-step steps (enter a code, set up with a QR code, backup codes), shared by
  sign-in, set-password and the account page
- `Hero`: full-bleed image hero with headline and two calls to action
- `CallToAction`: inverted panel of links
- `Footer`: wordmark, nav, credits
- `SiteGate`: the preview password form, rendered by `BaseLayout` only while `PUBLIC_SITE_PASSWORD_HASH` is set
- `Figure`: site image by key (`ratio`, `sizes`, `loading`, `fetchpriority`, `globalSlot`)
- `images/ConfigurableImage`: one img with srcset; `globalSlot` marks it admin replaceable; `altKey` translates its alt
- `admin/ImageUploadCard`: reusable upload card (`label`, `description`, `previewSrc`, `isCustom`, `endpoint`,
  `accept`, `maxBytes`)
- `admin/AdminTile`: one linked tile on `/admin` (`titleKey` / `descriptionKey` translate it)
- `admin/BackLink`: back link above a staff page heading (`href`, `i18n`); its arrow flips right-to-left
- `admin/ActivityLog`: the activity list, filled by `lib/users/activity.ts`'s `mountActivity(userId?)`

Reusable libs
- `lib/notices/notice.ts`: `paintNotices` fills any `[data-notice]` shell from `/notices/:key`
- `lib/seo/structured-data.ts`: `toJsonLd`, `setItemStructuredData` (an item page's JSON-LD, added once loaded)
- `lib/search/net.ts`: connection-aware timing (slower typing pause on 2G/3G, Data Saver detection)
- `lib/admin/ui.ts`: `el`, `say`, `chip`, `pager`, `setQuery`, `debounce`, `fillSelect` for staff pages
- `lib/auth/roles.ts`: roles, the abilities table (mirrors the API's), `can(role, ability)`, `rolesWith`, `roleLabelKey`;
  `lib/auth/session.ts`: `staffRole(auth)`, `apiFetch`, `storeSession`

Images
- Every width is generated ahead of time: `npm run build:images` writes them into `public/_img` with a manifest at
  `src/data/generated-images.json` (both gitignored). `npm run dev` and `npm run build` run it first.
- `src/lib/global-images/client.ts` asks the API which slots hold an uploaded image and swaps only those in. Any
  failure leaves the page as served, so the site renders with the API down.

Styling
- Tailwind utilities everywhere; `src/styles/global.css` holds only the theme tokens (`bg-surface`, `text-accent`,
  `font-display`, `py-section`…), focus/selection base rules and the `reveal` utility.

## Backend

Dev: `cd backend && npm run dev` (port 4001, override with `PORT`). Needs MongoDB; it seeds first.
Tests: `cd backend && npm test`: no network; `test/setup.js` starts the app on an ephemeral port with the in-memory
repositories from `test/fakes.js`, whose fixtures are the dev seed data itself.

Env (`.env`, template in `.env.example`)
- `PORT`, `AUTH_SECRET`, `CORS_ORIGINS`, `TRUST_PROXY` (hops in front; rate limiting keys on it; never `true`)
- `SESSION_IDLE_MINUTES` (30) / `SESSION_MAX_HOURS` (12): idle and absolute session limits
- `MONGODB_URI` / `MONGODB_DB_NAME` / `MONGODB_APP_NAME`, `DB_SLOW_QUERY_MS`
- `STORAGE_*`: object storage, see `.env.example`; `STORAGE_PRIVATE_BUCKET` (optional, for a feature that keeps files
  only staff may read; must differ from `STORAGE_BUCKET`); `IMAGE_MAX_BYTES` (10 MB)
- `ANALYTICS_ENABLED` / `ANALYTICS_DB_NAME` / `ANALYTICS_CACHE_SECONDS` / `GEOIP_DB_PATH` / `GEOIP_AUTO_UPDATE`
- `EMAIL_TRANSPORT` (`console` default, or `ses`), `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SES_*`
- `SITE_BASE_URL`: where invitation and reset links point (the frontend)
- `PORTAL_NAME` ("Starter App"), `PORTAL_TIMEZONE` (`UTC`; an invalid zone stops boot)
- `SEED_DEV_DATA`, `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` / `SEED_ADMIN_PASSWORD`, `SEED_ALLOW_REMOTE`

Endpoints
- `GET /health`, `/health/live`, `/health/ready`
- `POST /auth/login`, `/auth/refresh`, `GET /auth/me`; login and set-password answer a session or `{ twoStep:
  'verify'|'setup', challenge }` (10 minutes, one session, 5 wrong codes)
- `POST /auth/forgot-password` (always 202), `/auth/token-check`, `/auth/set-password`
- `POST /auth/two-step/setup`, `/activate`, `/verify` (with a challenge at sign-in, or a session for self-service);
  `GET|DELETE /auth/two-step`, `POST /auth/two-step/backup-codes`: your own two-step login; contract in the route file
- `GET|POST /admin/users` (`?role` `?twoStep=on|required|off` `?name` `?email`), `GET|PATCH|DELETE /admin/users/:id`,
  `POST /admin/users/:id/invite`, `/reset`, `/two-step/reset`, `GET /admin/users/:id/activity` (users.manage;
  own role, status, end date and deleting yourself, and the last active administrator: 409)
- `GET|PUT /admin/settings/two-step`: the policy, `all` or `selected` (settings.manage)
- `GET /admin/activity`: the audit log, newest first (`?before` `?action` `?user` `?limit`) (reports.read)
- `GET /global-images` (public), `GET /admin/global-images`, `POST|DELETE /admin/global-images/:slot`
- `GET /notices/:key` (public, cached 30s), `GET /admin/notices`, `PUT /admin/notices/:key` (portal admins)
- `POST /collect`: the tracker's page views (beacon, 2 KB max, 204 always, 429 past 120 a minute)
- `GET /admin/analytics/overview` (reports.read); contract in `src/routes/analytics.js`
- `GET /sitemap.xml`: public, the site's public pages at `SITE_BASE_URL`
- `GET /i18n/languages`, `GET /i18n/texts/:lang`: public, cached 60s; the enabled languages, one language's UI texts
- `GET|POST /admin/languages`, `PATCH /admin/languages/:code`, `GET|PUT /admin/i18n/texts/:lang` (portal admins);
  contract in `src/routes/i18n.js`

Reusable
- `requireAuth` (`src/middleware/requireAuth.js`): guard a route; puts the caller on `req.user`
- `staffRequest(corsOrigins)` / `requireAbility(ability)` / `requireTrustedOrigin` (`src/middleware/staff.js`): the
  staff route guards (no-store, signed in, trusted origin for writes, the ability; a refusal is logged `access.denied`)
- `createTwoStep` (`src/services/twoStep.js`) over `totp.js` (RFC 6238) and `secretBox.js` (AES-256-GCM from
  AUTH_SECRET): setup, activation, codes, backup codes, challenges; `sessionFor` (`src/services/sessions.js`)
- `createPrivateStorage` / `getObject` (`src/lib/storage/`): a private bucket, read only through the API (not wired
  in until a feature needs it); `readUploadedFile` reads a named, optional file field too
- `slugify` / slugs (`src/services/slugs.js`), `words` (`src/lib/search/`): addresses and search text for records
- `createLanguagesService` (`src/services/languages.js`): languages, with `isEnabled` / `enabledCodes` cached 30s;
  `createUiTextsService` (`src/services/uiTexts.js`): UI translations
- `rateLimit` (`src/middleware/rateLimit.js`): sliding window, in process
- `audited(action, describe)` / `auditMiddleware` (`src/middleware/audit.js`): name a route for the activity log
- `compressJson` / `cors`: mounted once in `app.js`
- `createMailer` (`src/lib/email/`): SES or console
- `createAuditLog` (`src/services/auditLog.js`): buffered writer, never throws, flushed on shutdown
- `createActivityService`, `createAdminUsersService`, `createAccountsService`, `createAccountTokens`,
  `createUsersService`: who may read the log, who may change whom, invitations/resets, one-time links
- `createToken` / `verifyToken`, `hashPassword` / `verifyPassword`: HMAC tokens and scrypt, no dependency
- `ROLES` (admin, editor, viewer) / `ABILITIES` (content.read, content.write, users.manage, settings.manage,
  reports.read) / `can(principal, ability)` / `toClaims` / `toPrincipal` (`src/services/access.js`)
- `requireString` / `optionalString` (`src/services/validation.js`)
- `renderMarkdown` (`src/lib/markdown/`), `readUploadedFile` (`src/lib/uploads/multipart.js`), the PDF check
  (`src/lib/documents/pdf.js`), the image layer (`src/lib/images/`), `createStorage` (`src/lib/storage/`)
- `createNoticesService` over `lib/notices/registry.js`: add a key to the registry and it is readable at
  `/notices/:key` and editable on `/admin/notices`
- `seedDatabase` / `seedTargetRefusal` (`src/services/seed.js`)
- repositories (`src/db/repositories/`): the only place a Mongoose query is issued

## Languages

English is the master language; every other language is a row in the database that portal admins add on
`/admin/languages`, any script and direction (seeded: English, Arabic right-to-left, Hindi). One address per page;
the language is the visitor's choice, kept in the browser. Staff pages are translated too.

- **Choosing**: the header's buttons (`lib/i18n/sync.ts`'s `chooseLanguage`) fetch that language's texts, cache them,
  then reload. The language list, the texts and the choice live in `localStorage` (`<STORAGE_PREFIX>.languages`,
  `.texts.<code>`, `.lang`), so `t()` is synchronous; every page refreshes them in the background, and a language that
  was switched off falls back to English. With the API down the site works in English or the cached language.
- **Fixed text**: English in code, one file per area in `lib/i18n/dictionaries/` (a flat key → English map, picked up
  automatically; a duplicate key fails the build). `data-i18n="key"` / `data-i18n-attr="alt=key;placeholder=key"` in
  markup and `t("key", vars)` in scripts; a key with no translation shows the English, marked `lang="en"`.
  Translations: `ui_texts` via `/admin/translations`, each with the English it was made from ("Needs updating").
- **Direction and fonts**: `<html lang dir>` from the language row; a row's optional Google Fonts family is put first in
  the font stacks (`--language-font`). Layout uses logical utilities (`ms-`, `pe-`, `start-`, `text-end`); "forward"
  arrows flip with `rtl:-scale-x-100`. Dates and numbers use `Intl` with the language code (`dateLocale()`).
- **Content**: public reads go through `apiUrl()`, which adds `?lang=` (an enabled code, else 400). The API answers each
  translatable field in that language where translated, else English, and names the English ones in `fallback`.
- **Storage** (`src/lib/i18n/translations.js`): English in the record's own fields; an optional `translations` map holds
  `{ <lang>: { field: { text, source } } }`, `source` a hash of the English it was made from ("needs updating").
- **Editors**: `lib/i18n/admin-panel.ts`'s `mountTranslationPanel`, one tab per enabled language.

## Analytics

Our own counting, in the API, with no third party; counts in a database of their own on the same MongoDB server.

- **The tracker** (`frontend/src/lib/analytics/tracker.ts`, loaded by `BaseLayout`) beacons each page view to
  `POST /collect`. Query strings are dropped. Nothing is sent from `/admin`, `/login` or `/set-password`, with Do Not
  Track, or with Data Saver on; the server ignores bots (`isbot`). Named events have a mechanism
  (`src/lib/analytics/paths.js`'s `EVENTS`), currently with none registered.
- **Nothing personal is stored.** A visitor is `sha256(daily salt + address + user agent)`, kept only in `seen`, and
  the salt only in `salts`, both deleted after 48 hours by TTL indexes. Visitors are counted per day.
- **Languages**: each view carries the language it was read in, counted per day and page.
- **Retention**: every count expires after 2 years (TTL index).
- **Countries**: DB-IP's free "IP to Country Lite" file (CC BY 4.0), read locally with `maxmind`, kept current by the
  server itself (`GEOIP_AUTO_UPDATE=false` turns that off; `npm run geoip:update` by hand). Needs `TRUST_PROXY`.
- **Indexes**: created by the server at start-up when missing; `npm run db:indexes` builds them too.

## Object storage

Cloudflare R2 through the S3 API in production, an S3 compatible emulator locally: `docker compose up -d`
(see `docker-compose.yml`, which deliberately has no mongo service). Uploaded images are processed into the widths of
their profile, stored under `{namespace}/{contentHash}/{width}.webp`, and served immutable (`global-images/{slot}`).
MongoDB holds keys and dimensions only, never bytes. Files only staff may read belong in a second, private bucket
(`STORAGE_PRIVATE_BUCKET`, `createPrivateStorage`) with no public address, downloaded through the API, which checks
access and logs it. Locally `docker compose up -d` creates both buckets.

## Database

MongoDB 8 via Mongoose 9 (pinned). One explicit connection (`src/db/connection.js`), `bufferCommands` off,
`autoIndex`/`autoCreate` off, `strictQuery` and `sanitizeFilter` on.

Setup: `cd backend && npm run db:indexes && npm run db:seed` (with `SEED_DEV_DATA=true` the server also seeds on start)
- `db:indexes` runs `syncIndexes()`: deliberate, never automatic; it also drops indexes the schemas do not declare.
- `db:seed` is idempotent and refuses a non-local URI unless `SEED_ALLOW_REMOTE=true`. It inserts the languages when
  missing, and creates one administrator (printed once if the password is generated).

Seed data lives in `backend/seeds/data.js`: **reference** (languages, always) and **dev** (only with
`SEED_DEV_DATA=true`; names start with `Test `, addresses on `.invalid`: staff in every role and state (`TEST_ADMIN`,
`TEST_ADMIN_2`, `TEST_EDITOR`, `TEST_VIEWER`, disabled, expired, invited, and `TEST_TWO_STEP_USER` with a known
secret and backup codes), a switched-off French, and a few Arabic and Hindi UI texts). The unit tests and the e2e suite
use these same fixtures.


Collections
- `users`: `{ name, status, expiresAt, identities[], role (admin|editor|viewer), twoStepRequired, twoStep: { enabled,
  secret (encrypted), backupCodes (hashed), lastStep } }`; identities `{ provider, subject, passwordHash }`
- `settings`: `{ _id: 'two-step', policy: 'all'|'selected' }` (missing = `selected`)
- `auth_tokens`: one-time invitation and reset links, only the SHA-256 stored, TTL a week after they lapse
- `audit_events`: the activity log, TTL 90 days
- `global_images`: `{ _id: <slot key>, asset, updatedBy }`
- `site_notices`: `{ _id: registry key, text, reviewed, updatedBy, translations }`; no row means the default text
- `languages`: `{ code, name, englishName, dir, enabled, position, font }`; never deleted, only switched off
- `ui_texts`: `{ lang, key, text, english }`, unique per language and key

Account states: `invited` (no password yet), `active`, `disabled`. `expiresAt` is checked at sign-in only.

Managing users: administrators manage every staff account. Nobody changes their own role, status or end date or
deletes themselves, and the last active administrator cannot be demoted, disabled, given an end date or deleted.
Two-step login: an administrator's policy says everyone, or only the people marked required, must use an authenticator
app; anyone else may turn it on. A change applies at each person's next sign-in.

Activity log: records writes, sign-ins (failed ones too) and staff reads by signed-in callers, for routes named with
`audited(...)`, refused staff requests (`access.denied`) and two-step events. Administrators see every row. Values are
never logged: a `PATCH` records which fields changed, not their values, and no code is ever written down.

Bearer tokens are self-contained and `requireAuth` never reads the database, so disabling or demoting someone takes
effect at their next token renewal.
