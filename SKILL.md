---
name: portal-starter
description: Creates a new, blank full-stack web app from a tested template, with an Astro + Tailwind static site, an Express (ESM) + MongoDB/Mongoose API, and a staff back office already working. The back office includes sign-in with two-step login, admin/editor/viewer roles, user invitations, an audit log, languages with right-to-left support, privacy-friendly analytics, S3/R2 image uploads, email, Playwright e2e tests and a Word/Markdown test report. Use this skill whenever the user wants to start, spin up, scaffold, bootstrap or kick off a new project, portal, site, app or client build "with the usual stack", "like the recruitment portal", "from my starter" or "from the template", even if they don't name the skill. Also use it when they want a fresh copy of this platform to build a different product on. Don't use it to add features to a project that already exists.
---

# Portal starter

Builds a new project from `assets/template/`. The template is a working app named "Starter App" whose
unit tests, build, type check and e2e suite all pass. It contains the platform and no product features,
so each new project starts from the same tested base and adds its own features.

## What the person gets

- `frontend/`: Astro 7 + Tailwind 4, fully static (no server). Home page, a placeholder About page, staff
  sign-in, and the `/admin` back office (users, two-step login, audit log, analytics, languages,
  translations, privacy notice, site images). White-label settings live in `src/data/site.ts` and
  `src/styles/global.css`.
- `backend/`: Express 5 API on Node ≥ 22.12, using MongoDB through Mongoose 9. Code is split into
  repositories → services → routes, and `createApp(deps)` takes its services as arguments, so tests can
  pass in in-memory fakes. Around 720 unit tests run with `node --test`, with no test framework.
- `e2e/`: Playwright against its own throwaway `<slug>_e2e` database and a fresh production build.
- `test-report/`: runs every suite and writes a Markdown, Word and PDF report.
- `docker-compose.yml`: a local S3-compatible store (Garage) for uploads. `start.command` and
  `stop.command` start and stop the dev servers on macOS.
- `CLAUDE.md` and `README.md`: the working rules and a map of every component and endpoint. Future work
  in the new project should follow them.

## Steps

1. **Get a name and a place.** You need the product name (for example "Acme Bookings") and a target
   folder. If the person gave neither, ask once for both. Default the folder to a sibling of the current
   directory named after the slug. Don't invent a product name.

2. **Run the scaffold script.** It copies the template, renames it everywhere, and writes
   `backend/.env` with a fresh random `AUTH_SECRET`:

   ```bash
   node <skill-dir>/scripts/scaffold.mjs <target-dir> --name "Acme Bookings" --git
   ```

   - `--slug`: lowercase id for package names, the database (`acme_bookings`) and the Mongo app name.
     The script derives it from the name, so pass it only when the person wants something else.
   - `--prefix`: the localStorage key prefix. It defaults to the slug. Every project runs on
     `localhost:4321` in dev, so a shared prefix would sign the person in to two projects at once.
     Leave the default unless asked.
   - `--git` only runs `git init`. Don't make a commit unless the person asks for one.
   - Names containing quotes, `$`, `<`, `>` or backslashes are refused, because the name is written
     into JS strings. For those, scaffold with a plain name, then set the real one in
     `frontend/src/data/site.ts`.

3. **Install and verify.** Run these in the new project:

   ```bash
   (cd backend && npm install && npm test)
   (cd frontend && npm install && npm run build && npx astro check)
   ```

   `npm run build` creates the image manifest that `astro check` needs, so the check passes only after a
   build. If MongoDB answers on `localhost:27017`, also run
   `cd e2e && npm install && npx playwright install chromium && npm test`. It only ever touches its own
   `*_e2e` database. Report the results as they were. One two-step-login e2e test can fail occasionally
   because authenticator codes depend on timing. If a test fails, rerun it once before treating the
   failure as real.

4. **Apply the brand if the person gave one.** Tagline, description and navigation go in
   `frontend/src/data/site.ts`. Hero and call-to-action text goes in
   `frontend/src/lib/i18n/dictionaries/common.ts` and the matching English in
   `src/components/Hero.astro` and `CallToAction.astro`. Colours, fonts and radii go in
   `frontend/src/styles/global.css`, and the hero image is `frontend/src/assets/images/hero.jpg`. The
   name in emails comes from `PORTAL_NAME` in `backend/.env`. If the person gave no brand, leave the
   neutral placeholder text.

5. **Hand over.** Tell the person where the project is and how to run it: `./start.command` on macOS,
   or `npm run dev` in `backend/` and in `frontend/`. MongoDB must be running, and
   `docker compose up -d` is only needed for uploads. The first API start prints a generated
   administrator password once. Its address is `SEED_ADMIN_EMAIL` in `backend/.env`, which defaults to
   admin@example.com. Mention that `SEED_DEV_DATA=true` loads test staff in every role. Their logins
   are in `backend/seeds/data.js`.

## When the person goes on to build features

Once the project exists, its own `CLAUDE.md` and `README.md` are the rules: read them first. For the
usual first task, adding a record type with staff pages and maybe a public page, follow
`references/adding-a-feature.md`. It lists every file in order and the hooks already in place for it
(the `content.read` / `content.write` abilities, the sidebar comment in `nav.ts`, the routes slot in
`app.js`, the sitemap's `itemPaths` and the tracker's `ITEM_PAGES`).

## Things that are easy to get wrong

- The two dev servers use fixed ports: API 4001, site 4321, and S3 on 3900/3902. Two scaffolded
  projects can't run their dev servers at the same time unless `PORT` and the Astro port are changed.
- The template must keep passing its own tests. If you change `assets/template/` itself (that is, you
  are improving the starter rather than a project made from it), scaffold a throwaway copy and run all
  three suites before calling the change done.
- Never copy `node_modules`, `dist`, `.env` or generated images into the template. The script skips
  them, but files added to the template by hand don't get that protection.
