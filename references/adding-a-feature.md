# Adding a feature to a project made from the starter

Use this recipe for the usual first job in a new project: a record type that staff manage in the back
office and that may also have public pages. The examples call it "articles"; rename to fit. Look at
an existing slice of the same shape before writing each layer. **Site notices** is the closest
(model → repository → service → route → admin page → dictionary). **Languages** shows a list with
create and edit.

Follow the project's own `CLAUDE.md`: reuse before writing, one responsibility per file, a test for
every response a route can return, and update `README.md` when you add or remove something.

## Backend (`backend/`)

1. **Model**: `src/db/models/article.js` exports a Mongoose `Schema` with `strict: 'throw'`,
   `timestamps: true`, an explicit `collection`, and `toJSON` using `stripInternals`. If visitors read
   the record in several languages, add `translations: { ...translationsSchema(FIELDS), default: undefined }`
   from `src/lib/i18n/translations.js`. Register it in `src/db/models/index.js`
   (`Article: connection.model('Article', articleSchema)`).
2. **Repository**: `src/db/repositories/articles.js`, `createArticlesRepository({ Article })`. This is the
   only place a Mongoose query runs. Return plain objects, set `.maxTimeMS(...)` on reads and writes,
   wrap writes in `mapDbError`, and never pass an object from a request straight into a filter
   (check `typeof x === 'string'`). Use `slugify` from `src/services/slugs.js` for public addresses, and
   `normalizeForSearch` / `queryWords` from `src/lib/search/words.js` for search text.
3. **Service**: `src/services/articles.js`, `createArticlesService({ repository, languages, ... })`.
   Validation (`requireString` / `optionalString` from `src/services/validation.js`) and rules live
   here. Throw the domain errors from `src/db/errors.js`; `app.js` turns them into 4xx responses. For
   translatable fields, `localize` serves the public and `forEditor` / `mergeTranslations` serve staff.
4. **Routes**: `src/routes/articles.js`. Start the file with a comment that states the API contract,
   following the other route files. Public reads go on the router directly (set `cache-control` if they
   can be cached). Staff routes go on a sub-router with
   `admin.use(staffRequest(corsOrigins), requireAbility('content.read'))`, and each write adds
   `requireAbility('content.write')` plus `audited('article.created', (req) => ({ target: {...} }))`, so
   it appears in the audit log.
5. **Wiring**: in `src/app.js`, add an `articles` dependency and mount the routes in the slot marked
   "Add the project's own feature routes here". In `src/server.js`, build the repository and service
   and pass them in. Add indexes to the schema. They're created by `npm run db:indexes`, never
   automatically.
6. **Abilities**: `content.read` / `content.write` already exist (admin: both; editor: both; viewer:
   read). Rename them or add more in `src/services/access.js` **and** `frontend/src/lib/auth/roles.ts`
   (the frontend mirrors the backend's table), then update `test/access.test.js`.
7. **Seed data** (optional): add reference rows or `DEV_*` fixtures to `seeds/data.js` and load them in
   `src/services/seed.js`. Dev data is named "Test …" and uses `.invalid` addresses.
8. **Sitemap and analytics** (only if there are public item pages): pass
   `itemPaths: () => service.publicPaths()` to `createSitemapService` in `server.js`. If an item is
   addressed as `/articles?a=<slug>`, add `{ "/articles": "a" }` to `ITEM_PAGES` in
   `frontend/src/lib/analytics/tracker.ts`.
9. **Tests**:
   - `test/articles.test.js` calls the service directly over an in-memory fake repository. Add the fake
     to `test/fakes.js`, and keep it to the same contract as the real repository.
   - `test/articlesRoutes.test.js` builds a small app with
     `createApp({ usersService: {}, articles, corsOrigins: [TRUSTED_ORIGIN] })` on port 0, makes tokens
     with `staffTokens()` (one per role), and sends requests with `asStaff(token, method, body)`. Test
     each status: 200/201, 400, 401, 403 for a viewer writing, and 404.
   - Import anything under `src/` through `importSrc`, never statically, then run `npm test`.

## Frontend (`frontend/`)

1. **Staff page**: `src/pages/admin/articles.astro` inside
   `<AdminLayout title titleKey section="articles" ability="content.read">`. Put the page's logic in
   `src/lib/articles/admin.ts`, using `apiFetch` from `lib/auth/session.ts` and the helpers in
   `lib/admin/ui.ts` (`el`, `say`, `pager`, `setQuery`, `debounce`, `fillSelect`). Hide write controls
   from viewers with `data-roles` / `rolesWith('content.write')`. For translatable fields, reuse
   `mountTranslationPanel` (`lib/i18n/admin-panel.ts`).
2. **Sidebar and dashboard tile**: add `"articles"` to `AdminSection` and an entry to `ADMIN_NAV` in
   `src/components/admin/shell/nav.ts`, where the comment shows the shape. The dashboard's tiles come
   from the same list.
3. **Text**: add a dictionary file, `src/lib/i18n/dictionaries/articles.ts` (keys like
   `"articles.title"`). Add `"shell.nav.articles"` to `shell.ts`, and
   `"admin-home.articles.title"` / `".description"` to `admin-home.ts`. Use `data-i18n="key"` in
   markup and `t("key")` in scripts. A duplicate key fails the build.
4. **Public pages**: a real `src/pages/articles.astro` replaces the placeholder that `[slug].astro`
   generates for each `NAV_ITEMS` entry in `src/data/site.ts`. The site is static, so read data in
   the browser through `apiUrl()`, which adds `?lang=`. Use logical utilities (`ms-`, `pe-`,
   `text-end`) so right-to-left layouts work. For item pages, add their JSON-LD with
   `setItemStructuredData` once the item has loaded.
5. **Images**: `admin/ImageUploadCard` and the backend's `src/lib/images/` pipeline handle uploads. For
   files only staff may read, wire `createPrivateStorage` (`src/lib/storage/`) into `server.js` and set
   `STORAGE_PRIVATE_BUCKET` (docker compose already creates `portal-private`).

## E2E and the report

- Add `e2e/tests/articles.spec.js`. Use the `admin` / `editor` / `viewer` fixtures and `signIn(session,
  path)`. Each test creates its own records, so tests can run in parallel. Tag tests that upload
  files `@uploads`.
- Add plain-language names for the new test files to `test-report/src/areas.js`.

## Finish

Run `npm test` (backend), `npm run build && npx astro check` (frontend) and the e2e suite. Then update
`README.md`: pages, components, endpoints and collections, one line each.
