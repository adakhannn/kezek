# Contributing To Kelchi

Status: current engineering guidance, reviewed 2026-11-01. Maintained by repository maintainers; no individual owner is assigned.

This document describes the default contribution workflow. Start with [the documentation index](docs/README.md) and [current scope](docs/PROJECT_STATUS.md). A command in a guide is not authorization to resume the closed WEB campaign or operate on a remote environment.

## Repository Shape

The repo is a `pnpm` monorepo with:

- `apps/web`: Next.js application and API layer
- `apps/mobile`: Expo / React Native application
- `packages/core-domain`: shared domain logic
- `packages/shared-client`: shared client-safe helpers, DTOs, and formatters

## Default Expectations

Before opening a PR:

- keep changes scoped
- avoid unrelated refactors
- update documentation when behavior or workflow changes
- prefer small testable extractions over large rewrites

## Documentation-only changes

From the repository root, run `pnpm check:docs-links` (or its direct equivalent `node scripts/check-doc-links.mjs`) and inspect `git diff --check`. Do not run application tests, builds, browsers, migrations, or old verification emitters solely for prose changes. Preserve immutable campaign evidence and acceptance records. If documentation tooling changes, verify that tooling without starting the product. A Markdown file under `apps/web` or `apps/mobile` remains a documentation-only change.

## Required Checks For Product Changes

### If you changed `apps/web`

Run:

```bash
pnpm -C apps/web lint
pnpm -C apps/web typecheck
pnpm -C apps/web test
```

Run `test:coverage` when you changed:

- service logic
- route-layer behavior
- validation
- repositories
- domain-adjacent logic

```bash
pnpm -C apps/web test:coverage
```

Coverage source of truth:

- `apps/web/jest.config.js`
- coverage is measured over all of `apps/web/src` (excluding tests, `generated/`, `types/`); thresholds are a ratchet at the measured baseline — raise them as coverage grows, never lower them to pass a change

Run E2E when you changed critical user flows such as:

- booking
- auth
- finance workspace
- shift flows
- admin flows

```bash
pnpm -C apps/web test:e2e
```

### If you changed `apps/mobile`

Add a line to `docs/mobile/BUILD_CHECKLIST.md` in the same commit: what to check on the device after the next build. A user-visible change goes to the website and the app together; when one side does not need it, say so in the commit.

Run:

```bash
pnpm -C apps/mobile typecheck
pnpm -C apps/mobile test
```

Use mobile tests as the baseline smoke suite for:

- auth screens
- navigation
- booking steps
- cabinet and staff screens

### If you changed shared packages

Run the relevant consumer checks too.

At minimum:

- `pnpm -C apps/web typecheck`
- `pnpm -C apps/mobile typecheck`

And add or update tests for the shared module when appropriate.

### If a test has fixed dates

A test whose data carry fixed dates holds the calendar at the day they belong to: `holdDate('2026-12-12T06:00:00Z')` from
`apps/web/src/__tests__/helpers/heldDate.ts` (website) or `apps/mobile/src/__tests__/heldDate.ts` (app). Only `Date` stands
still, the timers stay real. With the real clock such a test passes only for a while: on 1 January 2027 the dates of December
got their year, a package ran out, and twelve tests failed right after a release. A database check of the edge of a day or
a month also says what it expects between midnight in Bishkek and midnight in UTC, six hours later.

## Architecture Rules

Prefer these boundaries:

- business rules -> `packages/core-domain`
- cross-client DTOs, formatters, and safe helpers -> `packages/shared-client`
- transport, auth wiring, request parsing, persistence adapters, UI composition -> app code

In `apps/web`, routes should stay thin:

- transport
- auth/context
- validation
- delegation to lower services or domain logic

Do not grow route handlers into large orchestration files.

A route that takes the id of a record from the path is added to the isolation matrix ([apps/web/e2e/isolationMatrix.ts](apps/web/e2e/isolationMatrix.ts)): the owner of another business must get 403 or 404. `isolationMatrix.test.ts` fails until the route is there or is named with the reason it cannot be called.

Migrations in `supabase/migrations` are applied by their 14-digit prefix. A new one must sort after every existing
one (`pnpm check:migrations`, in the pre-commit hook and in CI; audit A9): prefixes already reach `20261231…`, so the
next file continues the sequence (`2026123150…`) or starts with `2027…`. Applied migrations are never renamed.

A migration that changes an existing function copies it from
[`supabase/generated/function-definitions.sql`](supabase/generated/function-definitions.sql) — the body the whole chain
produces — never from an older migration, which may miss later fixes (audit A10). Regenerate the definitions and the
catalog in the same commit (`pnpm generate:function-catalog`; `pnpm check:function-catalog` in CI fails otherwise): the
commit diff of that file is the real change of the function, and a line that disappears there is a fix the copy lost.

A changed function is checked on the full chain too, not only in the disposable suites that name it: `pnpm test:sql`
(all scenarios of `supabase/tests_critical_scenarios.sql`), `pnpm test:sql:walk-in`, `pnpm test:sql:queue-and-slots` and
`pnpm test:sql:booking-events`. The time of a booking and of a place in the live queue is one calendar: a change to either is
checked by both queue suites ([WALK_IN_QUEUE](docs/WALK_IN_QUEUE.md)).

In a probe (`scripts/sql/probe-*.sql`) compare what an answer holds with `is distinct from`, not `<>`: a missing key gives null,
`null <> 'x'` is null, and an `if` on it raises nothing. A new check is shown to fail once without the rule it guards.
Without a local `psql`, pipe `begin;` + the scenarios + `rollback;` into `docker exec -i <db container> psql -v ON_ERROR_STOP=1`.

A row policy asks who the viewer is once per query, never once per row and never through other tables (B-104):

- the businesses, masters, branches and services of the viewer come from the lists `private.viewer_*_ids()` in a scalar subquery:
  `biz_id = any ((select private.viewer_owner_biz_ids())::uuid[])`, next to `(select public.is_super_admin())`. A policy that reads
  `user_roles`, `staff` or `businesses` itself drags the policies of those tables into every query of a signed-in person:
  preparing such a query took ten times longer than answering it;
- no function gets a column of the row: asked per row, 20 000 rows took a second;
- a row that is visible because another one is (the services of a booking) leans on the policies of that table with a plain
  `exists (select 1 from public.bookings b where b.id = booking_id)`;
- a helper that every request asks is written in plpgsql: it keeps its plan for the connection, a function in sql is planned
  anew at each call.

`scripts/test-lighter-row-policies-isolated.cjs` compares who reads, changes, deletes and adds what, and fails when a policy of the
main tables reads the roles inside the query.

Links in `apps/web` are `@/components/ui/IntentLink`, not `next/link` (enforced by ESLint in `src/app`): it prefetches
a page when somebody reaches for the link with a mouse, a pen or the keyboard. A finger prefetches nothing: between the
touch and the press there is no time to gain, only two more requests beside the page itself. A plain `next/link` prefetches every visible link, and each of those is a
server call here: the home page made 28 of them, the owner's cabinet about 40. While a page is opening, a second press on
its link asks for nothing more (for 8 seconds), and `OpeningLine` in the root layout shows the line at the top of the
window; it hears of every navigation from the router, by a link or by `router.push()` (`src/instrumentation-client.ts`),
so a page adds nothing of its own. In a menu the icon of a link goes into `<LinkIcon>`: a turning ring takes its place.

A page of `apps/web` is as slow as the number of times in a row it waits for the database: one question takes from 50 ms
to a second or two, however small it is, and questions asked together take as long as one (B-102). So:

- everything a page needs is asked at once, in one `Promise.all()` right after the context. A question waits for another
  one only when it needs the answer; one that turns out to be needless costs less than a wait;
- `getBizContextForManagers()` has already found out by what right the cabinet is open: use `canEditBusiness(context)` or
  `context.access === 'owner'` and do not ask the database again ([ADR](docs/BIZ_CONTEXT_RESOLVER_ADR.md));
- what every page knows about the signed-in person comes from `getViewer()` (`src/lib/viewer.ts`): one question to the
  database, however many parts of the page want to know. In the browser the same answer is `readViewerAccount()`. A new
  fact about the person that every page needs goes into `viewer_account()`, one that only the home page needs into
  `viewer_home()`, and not into a question beside them (W-006). The live database gets it before the site does: an
  answer without a flag that the site expects is not taken at all, or a cabinet would vanish for everybody in silence;
- outside the owner's cabinet the first questions go out together with `auth.getUser()`: `getUserAndReadAhead()` in
  `src/lib/callerAhead.ts`. Nobody has confirmed that account yet, so it is for reading only, and only what belongs to it;
- a page that reads with the visitor's own client shows nothing of it before `auth.getUser()` has named them either:
  «Выйти» on another device ends the session, but the database answers its token for up to an hour more;
- what is read with the service client before the right to it is known is limited to the caller's own business, and is
  shown only after the check;
- a client component gets the roles from the page that draws it (`getShellViewer().roles`): `viewer.ts` is for the server;
- a page opened anew begins with what the browser remembers of the person, and the answer of the database follows it:
  `getViewerAtHand()` in `src/lib/viewerAtHand.ts` (W-007). That is for drawing only. Whatever decides what a person may see
  or do asks `getViewer()` or `getShellViewer()`; `viewerAtHand.test.ts` lists the files that may draw from the memory.

`src/__tests__/lib/pageTrips.test.tsx` counts how many times in a row the main pages wait. When a number there grows, a
question has begun to wait for another one: ask them together, or write in the test why it has to wait.

The header and whatever else every page loads does not import `@/lib/supabaseClient` directly (62 KB before the page
works): `onAuthChange()` and `hasSessionCookie()` are in `src/lib/browserSession.ts`, one-off calls use `await import()`.

A cookie that has to outlive the visit is written in the browser with `writeLastingCookie()` and has its line in
`src/lib/keptCookies.ts`: an iPhone forgets in a week whatever a page has written with `document.cookie`, so the server keeps
a copy beside it (B-118). A cookie that only the server reads is set by the server, `HttpOnly`. Name every new one in the
privacy policy (`legal.privacy.s7.*`, [draft](docs/legal/PRIVACY_DRAFT.md)).

Supabase clients in `apps/web` come from the factories (enforced by ESLint):

- `createSupabaseServerClient()` — the caller's cookie session (RLS applies), one client for a whole page;
- `createSignInClient()` — for a route that signs a browser in: the session goes into the cookies of its own answer, and
  `signInDestination()` says where to go (W-008);
- `renewSession()` — the only place on the server that renews a session for the browser. Only a clear answer that the session is
  over signs a person out, never a busy or silent Supabase Auth ([how it works](docs/SIGN_IN.md#как-вход-продлевается));
- `createSupabaseAdminClient()` / `getServiceClient()` — service role, bypasses RLS: only after the caller's permission is checked, never in client components.
  A page checks the person itself, before its first read: the check of its layout does not protect it, because Next renders
  the two apart and puts everything the page has read into the answer (`pagesCheckThemselves.test.ts` looks after it);
- `SUPABASE_SERVICE_ROLE_KEY` is read only by `src/lib/env.ts`; use `isSupabaseServiceRoleConfigured()` for presence checks;
- `src/app/**` must not import `@supabase/ssr` or `createClient` directly.

## Documentation Rules

Update docs when you change:

- architecture or module boundaries
- product behavior
- testing workflow
- roadmap or current operational plan

The step-by-step help for people (`/help` on the site, «Помощь» in the app) is a part of the feature: when the steps, the conditions or the place of a button change, change the guide in the same commit ([docs/HELP.md](docs/HELP.md)). The names of buttons follow the dictionaries by themselves.

Real places use Kelchi since January 2027. Before every release, check that these still tell the truth, and put the corrections in the same release: the help in three languages and its pictures, the three presentations (`apps/web/public/slides`), the business page and the tariffs, the legal drafts, the documents in `docs/` and [the checklist of the app build](docs/mobile/BUILD_CHECKLIST.md).

Maintain one primary document per topic, as defined in [docs/README.md](docs/README.md). Include document status and review date; preserve the observation date of historical evidence. Use repository-relative links. Distinguish current implementation, design proposals, test results, and deployed facts.

When adding a current guide, link it from the relevant index and regenerate [the document catalog](docs/DOCUMENTATION_MAP.md) with `node scripts/generate-docs-catalog.mjs --write`. Current guides are discovered automatically; historical evidence is excluded by [docs-lib.mjs](scripts/docs-lib.mjs). State the audience, prerequisites, source of technical claims, and expected outcome. For API examples, identify the route/helper and whether validation was by source inspection or execution; a passing link check verifies neither the behavior nor the product.

Every explicit HTTP method must have one source-reviewed `api-contract` marker in a [thematic API guide](API_DOCUMENTATION.md). After reviewing an API change, regenerate `node scripts/generate-api-catalog.mjs --write`; this updates the export map and the fingerprint of directly linked source files. Do not treat regeneration alone as contract review. Documentation tooling changes also require `node --test scripts/docs-tools.test.mjs`. The AST catalog uses the TypeScript devDependency and does not load application modules.

### Как писать справочник

Справочник отвечает на вопросы читателя, а не отчитывается о проверке. Порядок (аудит D25):

1. **Что это** — одно-два предложения: для кого и зачем.
2. **Как работает** — правила, условия, числа и исключения настоящим временем.
3. **Где в коде** — ссылки на файлы, миграции, маршруты.

Дата последней сверки — одна строка в начале. Ход проверки, номера прогонов, списки «сделано/не сделано» и история решений живут в коммите, [BUGS](docs/BUGS.md), аудите или архиве. Старые документы переписывают по этому порядку, когда их всё равно меняют.

Main active documents:

- [README.md](README.md)
- [docs/README.md](docs/README.md)
- [GETTING_STARTED.md](GETTING_STARTED.md)
- [PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md)
- [TESTING_GUIDE.md](TESTING_GUIDE.md)
- [docs/OPERATIONS.md](docs/OPERATIONS.md)
- [docs/RUNBOOKS.md](docs/RUNBOOKS.md)
- [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md)

Historical wave plans are catalogued in [docs/archive/README.md](docs/archive/README.md). They do not assign current work. New code-review findings go in [docs/BUGS.md](docs/BUGS.md); [docs/ENGINEERING_FINDINGS.md](docs/ENGINEERING_FINDINGS.md) is closed history that explains the ENG ids; WEB acceptance facts remain in the campaign ledger, following its handoff.

## Review Checklist

Before sending a PR, ask:

- is the change in the right layer?
- did file size or responsibility get worse?
- are the risky paths tested?
- do docs still match reality?
- did I leave the repo easier to understand than before?
