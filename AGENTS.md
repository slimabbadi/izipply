> **Installing izipply for someone?** If you were asked to install izipply for a person rather than change its code, follow [SETUP-AGENT.md](SETUP-AGENT.md). **Changing the code?** Read on.

# izipply

- Read [PRODUCT.md](PRODUCT.md) for owner confirmation, Gmail, and sync constraints. Read [DESIGN.md](DESIGN.md) before UI work.
- Reuse a component or class from the [DESIGN.md](DESIGN.md) Inventory before making a new one; add any new shared component or class to the Inventory in the same PR (`tests/design-inventory.test.ts` fails otherwise).
- Use SQL counts for badges, and select only the columns a list or batch consumes. Pin important query counts in [web/tests/data.test.ts](web/tests/data.test.ts). For growing tables, compare `EXPLAIN (ANALYZE, BUFFERS)` on seeded Postgres and verify new indexes through the Drizzle migrations.
- Use `writeJobs` before taking email row locks when one owner action writes both jobs and emails. Check rollback on a failing write so the board and inbox commit together.
- Handle background promise failures where the work is launched. Release timers, listeners and connections on error, cancellation and abort to keep retries bounded.
- `pnpm lint` (type-aware ESLint, run by `pnpm check`; it generates the Next and wrangler types first) rejects floating promises, `void promise` without a terminal handler, async listeners, empty catch blocks and handlers that discard a rejection. End fire-and-forget work with `.catch(handler)` or `launch(what, work)` from [src/lib/tasks.ts](src/lib/tasks.ts), and show an error where the user started the action. In server actions and route handlers, never return a caught error's text to the client. Build day timestamps with `dayMoment` ([web/lib/dates.ts](web/lib/dates.ts)) or `calendarDay` ([src/lib/calendar-day.ts](src/lib/calendar-day.ts)), never from a `T12:00:00Z` string. Reach `localStorage` and `sessionStorage` only through [src/lib/safe-storage.ts](src/lib/safe-storage.ts), and check `.ok` or `.status` before reading any `fetch` body in components and entrypoints. Never hard-delete `jobs`; set `deletedAt` so sync can't resurrect the job. Where discarding or showing is right, add `// eslint-disable-next-line <rule> -- <why>`. The project's rules live in [eslint-rules/](eslint-rules) with RuleTester fixtures in `tests/lint/`: add a fixture, valid and invalid, with every rule change. `tests/lint-probes.test.mjs` fails if typed rules stop reporting in any workspace. typescript-eslint runs on a TypeScript 6 compiler through [.pnpmfile.cjs](.pnpmfile.cjs) because TypeScript 7 has no JS API; `tsc` stays on 7.
- Run the [extension size check](scripts/check-extension-size.mjs) after changing browser dependencies. Keep dev tooling and package manager caches out of the worker image. CI checks the bundle and the worker image.

## Before you open a PR

Fill in the [PR template](.github/pull_request_template.md); `Closes #N` needs every criterion marked done, else `Refs #N`. CI checks that, that sync changes update the "What syncs" section of PRODUCT.md, that a new table or column answers the backfill question, that existing migrations are untouched, and that changes to the guards state why.

- Change only the surface a criterion names, and state before and after behaviour for shared paths.
- Undo or restore only what your action changed. Never overwrite input the owner made since.
- Implement every lifecycle end the spec names (navigation, abort, error) and test each.
- Build results from the operation's return value, not from stored status fields.
- Write at least one adversarial test per criterion. Never pin a behaviour change nobody asked for. Back every code comment and PR claim about behaviour with a test on the production path.
- New data: list every place it enters and leaves (sync push and pull, export, import, sanitizers on every write path, soft delete and undelete) and cover each. A table or column derived from existing rows needs a backfill in its migration and a test of it. [src/lib/sync-contract.ts](src/lib/sync-contract.ts) and `export completeness` in [web/tests/data.test.ts](web/tests/data.test.ts) fail when keys or columns are added without a decision. `tests/sync.test.ts` replays the queue in `tests/fixtures/sync-mutations.json` (never edit it) through the current loader and sender, so a new protocol field must be optional or come with a migration of stored queues. No test runs another release: check by hand that an older extension can still push to and pull from the new server.
- Jobs are soft-deleted (`markDeleted`). Test delete behaviour through the production path, never a hard `DELETE`.
- If the spec assumes something that does not exist, or would send new data to the server, stop and report.

## CI budget

- Target PR critical path: **≤ 2 min** with warm caches (≤ 2m 30s cold). Every PR commit runs CI once (never duplicate `push` + `pull_request` runs).
- Put every new test in the fastest layer that covers the behaviour: prefer Vitest unit/PGlite tests over browser E2E, and never add a Playwright E2E test when a unit test can prove the same contract.
- Keep `e2e/global-setup.ts` to a single Postgres container and a single Next dev server; never add another long-running server to global setup (spawn one-off servers inside the single spec that needs them).
- Every workflow must define top-level `concurrency` (with `cancel-in-progress` gated on `pull_request`, never cancelling `master` or release runs), every non-reusable job must set `timeout-minutes`, every `actions/setup-node` step must enable caching (`cache: pnpm`), and expensive jobs (E2E, Docker builds, CodeQL, OSV) must use path filters on PRs where safe. [scripts/check-workflows.mjs](scripts/check-workflows.mjs) enforces the structural rules in `pnpm check` and CI.
- Measure before and after any CI change (per-job median/p90 from `gh run view --json jobs`, plus at least one warm-cache PR run) and include the numbers in the PR body.
- Visual regression baselines run in CI and through `pnpm e2e:visual` (Docker); regenerate them with `pnpm e2e:visual:update`. Local `pnpm e2e` skips the screenshot spec outside CI.
