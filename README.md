# portal-starter

A Claude Code skill that creates a new, blank full-stack project from a tested template:

- **Frontend**: Astro 7 + Tailwind 4, fully static
- **Backend**: Express 5 (ESM, Node ≥ 22.12) + MongoDB via Mongoose 9
- **Platform already built**: staff sign-in with two-step login, admin/editor/viewer roles, invitations, audit
  log, languages and right-to-left text, privacy-friendly analytics, S3/R2 image uploads, email, site notices
- **Tests**: ~720 backend unit tests (`node --test`), ~165 Playwright e2e tests, and a Markdown/Word/PDF test report

The template contains no product features. It is a working app called "Starter App" that the skill copies and
renames for each new project.

## Install

Put this folder (or a clone of the repo) where Claude Code looks for skills:

```bash
git clone <this-repo-url> ~/.claude/skills/portal-starter
```

Then ask Claude something like *"start a new project called Acme Bookings using the portal starter"*.

## Use without Claude

```bash
node scripts/scaffold.mjs ../acme-bookings --name "Acme Bookings" --git
```

Options are documented at the top of `scripts/scaffold.mjs`. You need Node 22+. Running the app needs MongoDB
on `localhost:27017`; uploads also need `docker compose up -d`.

## Layout

```text
SKILL.md                        instructions Claude follows
scripts/scaffold.mjs            copy + rename + fresh AUTH_SECRET, no dependencies
references/adding-a-feature.md  the recipe for a project's first record type, layer by layer
assets/template/                the starter app itself (has its own README.md and CLAUDE.md)
```

## Changing the template

Edit `assets/template/`, then check that a fresh copy still passes:

```bash
node scripts/scaffold.mjs /tmp/check --name "Check App"
cd /tmp/check
(cd backend && npm install && npm test)
(cd frontend && npm install && npm run build && npx astro check)
(cd e2e && npm install && npx playwright install chromium && npm test)   # needs MongoDB
```

`assets/template/.claude/skills/ponytail` is a separate MIT-licensed skill that the template's `CLAUDE.md` refers to.
