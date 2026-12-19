# Starter App

Two independent npm projects in one repo. There is no root `package.json`, so
install and run each one from its own directory:

- `frontend/` — Astro + Tailwind site
- `backend/` — Express (ESM) API server

## Working in this repo

**Before creating anything new, read `README.md`.** It lists the existing frontend
components and backend endpoints. Reuse what is already there instead of adding a
near-duplicate component, route, or helper.

**After making codebase changes, update `README.md`** so it stays accurate:

- New/removed/renamed component → update the components list.
- New/removed/changed route → update the endpoints list.
- New top-level directory → update the structure tree.

Keep `README.md` short. It is a map, not documentation: enough to see the shape of
the codebase and what can be reused. No prop tables, no request/response schemas,
no setup walkthroughs — one line per item.

## UI hints

`docs/ui-hints/` holds wireframes or mockups for this project (index in its README). Before
building or changing a screen, open the matching hint, if there is one, and follow its
structure, labels and flows, using the site's own tokens and components.

## Code quality

Follow best coding practices. Keep files focused on one responsibility — when a file
grows long or its logic gets complicated, split it into separate files rather than
letting it accumulate:

- Backend: move routes out of `src/server.js` into `src/routes/`, shared logic into
  `src/services/` or `src/middleware/`. `server.js` stays app setup + wiring.
- Frontend: pull repeated markup out of a page into `src/components/`, shared layout
  into `src/layouts/`, helpers into `src/lib/`.

Prefer small, clearly named modules over one large file with sections.

Apply the `ponytail` skill (`.claude/skills/ponytail/SKILL.md`) by default on coding
tasks: reuse before writing, stdlib and native platform features before new
dependencies, smallest change that actually works. Splitting a long file is a
refactor of code that exists — not a reason to scaffold directories ahead of need.

## Backend tests

The backend has unit tests under `backend/test/`, run with `cd backend && npm test`
(Node's built-in test runner — no test framework dependency, keep it that way).

When you change backend code, add or update tests alongside it:

- New or changed route → a test per response it can return (success, each 4xx).
- New or changed service/middleware → a test per branch, including the failure paths.
- Bug fix → a test that fails without the fix.

Run `npm test` before reporting backend work as done. Conventions:

- One test file per module under test, named `<module>.test.js`. Where that name is
  already taken — a route and a service of the same name — the second is
  `<module>Routes.test.js`. A module and the repository behind it may share one file.
- `test/setup.js` pins the test env and exports `startServer()` (app on an ephemeral
  port) and `importSrc()`. Anything under `src/` that reads `process.env` at import
  time must be imported through `importSrc`, never statically.
- Test through the HTTP surface for routes and middleware; call the module directly
  for pure logic like `src/services/`.
- No network, no real credentials, no fixed ports.

## Design for reuse

When designing a component or endpoint, think about reusability before writing it.
Build the general piece once and use it in several places rather than a one-off per
page or per caller. Ask: is this variant of something that already exists (check
`README.md` first)? Would a prop or parameter cover both cases instead of a second
file? Keep it configurable enough to reuse, without inventing options nothing needs.

## Use multiple agents

When a task splits into parts that do not depend on each other, run them as parallel
subtasks with the Agent tool instead of doing them one at a time — spawn them in a
single message so they run at once. Typical splits: the frontend and backend halves of
a feature, several independent components or endpoints, a broad search or audit across
the repo.

Each subagent starts with no memory of this conversation, so give it what it needs:
the files to touch, the conventions above, and what to report back. Keep their scopes
separate — never have two agents edit the same file.

Do the work yourself when it is small, sequential, or when one part's result decides
what the next part should be.

## Ask when in doubt

If the request is ambiguous or you are unsure — which approach, where something
belongs, what the expected behaviour is — ask before writing code. A short question
is cheaper than the wrong implementation. Do not guess at a design decision and do
not silently pick one interpretation; state the options and let the user choose.

Still make ordinary judgment calls (naming, file placement, obvious defaults) without
asking. Ask when the answer would change what gets built.
