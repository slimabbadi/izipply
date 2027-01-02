# Agent checks and PR procedures

Conditional verification and PR details referenced from [AGENTS.md](../AGENTS.md). Read the sections a change triggers before editing.

## Local verification

Choose the highest applicable level by behaviour and blast radius. Escalate uncertain changes. The lead maps each criterion to evidence and assigns each check once. Explicit requirements and the feature-specific checks below still apply.

| Level | Scope | Local evidence |
| --- | --- | --- |
| Light | Docs, copy, isolated presentation | Check affected links or docs tests. For CSS use `pnpm lint:css`. Run focused tests and provide visual evidence for UI. |
| Standard | Components, ordinary logic, shared layout | Light checks as applicable, affected package typecheck, lint changed code and run relevant suites (`pnpm check:fast` does all three). Use `pnpm check:web` and `pnpm test:web tests/<file>.test.ts` for web. |
| Critical | Auth, owner data, sync, migrations, deployment, verification tooling, broad or uncertain impact | Run `pnpm check` once on the integrated candidate plus the relevant specialized checks. |

Use `pnpm check:fast` while editing, and once before pushing a Light or Standard change to code: types, plus lint and tests for what changed since the branch left `origin/master`. It selects tests by import and always adds the tests that read files from disk. Commit first for the run before a push: on a clean tree it lints every file and saves the types and lint result, which the push hook reuses. CI runs the full suites on the PR, so do not repeat them locally. Before pushing a Critical change, run the full `pnpm check` once instead: the fast check is not evidence for it. Use `pnpm exec vitest run tests/<file>.test.ts` for root tests. Select browser specs by behaviour, including viewport requirements. Combine compatible specs in one run. For visual changes retain reviewed before/after evidence and approval before updating snapshots. Inspect changed images and verify the resulting baselines with `pnpm e2e:visual`. After extension changes run `pnpm build && node scripts/check-extension-size.mjs`.

The push hook still checks types and lint for the checked-out head. PR CI runs every job of the CI workflow on every pull request; the Security workflow still skips some jobs by changed path. Check actual results before relying on CI. Run any required uncovered checks locally. If no equivalent CI will run, use `pnpm check` for a final full code verification, or report a focused handoff with broad verification pending. Never report a failed full run as passed after an isolated retry.

Local `pnpm check` and `pnpm check:fast` use slot zero of the browser semaphore so they cannot overlap one another across worktrees. Browser runs can use other available slots. Use the public commands directly. Record reported lock waits separately from execution time.

## PR checks

CI checks that sync changes update the "What syncs" section of [PRODUCT.md](../PRODUCT.md), that a new table or column answers the backfill question, that existing migrations are untouched, and that changes to the guards state why.

## New data and sync

A table or column derived from existing rows needs a backfill in its migration and a test of it. [src/lib/sync-contract.ts](../src/lib/sync-contract.ts) and `export completeness` in [web/tests/data/export.test.ts](../web/tests/data/export.test.ts) fail when keys or columns are added without a decision. [tests/sync.test.ts](../tests/sync.test.ts) replays the queue in [tests/fixtures/sync-mutations.json](../tests/fixtures/sync-mutations.json) (never edit it) through the current loader and sender, so a new protocol field must be optional or come with a migration of stored queues. No test runs another release: check by hand that an older extension can still push to and pull from the new server.

## Queries and migrations

For growing tables, compare `EXPLAIN (ANALYZE, BUFFERS)` on seeded Postgres and verify new indexes through the Drizzle migrations.

## Lint rule changes

Every rule change gets a valid and an invalid fixture in [tests/lint/](../tests/lint/); [tests/lint-probes.test.mjs](../tests/lint-probes.test.mjs) fails if typed rules stop reporting. typescript-eslint runs on a TypeScript 6 compiler through [.pnpmfile.cjs](../.pnpmfile.cjs) because TypeScript 7 has no JS API; `tsc` stays on 7.

## Extension bundle and worker image

Run the [extension size check](../scripts/check-extension-size.mjs) after changing browser dependencies. Keep dev tooling and package manager caches out of the worker image. CI checks the bundle and the worker image.

## CI budget

- Target PR critical path: **≤ 2 min** with warm caches (≤ 2m 30s cold). Every PR commit runs CI once (never duplicate `push` + `pull_request` runs).
- Put every new test in the fastest layer that covers the behaviour: prefer Vitest unit/PGlite tests over browser E2E, and never add a Playwright E2E test when a unit test can prove the same contract.
- CI runs the browser tests in 4 shards with 2 workers each. Shards split them evenly by count; add weights or a shard only when measured job times call for it.
- A browser test that only passes on its retry fails CI (`failOnFlakyTests`). Fix its cause instead of rerunning; the [nightly flake hunt](../.github/workflows/flake-hunt.yml) comments on its issue when the set of failing tests changes.
- Keep [e2e/global-setup.ts](../e2e/global-setup.ts) to a single Postgres container and a single Next dev server; never add another long-running server to global setup (spawn one-off servers inside the single spec that needs them).
- Every workflow must define top-level `concurrency` (with `cancel-in-progress` gated on `pull_request`, never cancelling `master` or release runs), every non-reusable job must set `timeout-minutes`, every `actions/setup-node` step must enable caching (`cache: pnpm`), and no job that `CI result` needs may have an `if:` condition. The Security workflow's expensive jobs (CodeQL, OSV, image builds) use path filters on PRs where safe. [scripts/check-workflows.mjs](../scripts/check-workflows.mjs) enforces the structural rules in `pnpm check` and CI.
- Measure before and after any CI change (per-job median/p90 from `gh run view --json jobs`, plus at least one warm-cache PR run) and include the numbers in the PR body.
- Visual regression baselines run in CI and through `pnpm e2e:visual` (Docker); regenerate them with `pnpm e2e:visual:update`. Local `pnpm e2e` skips the screenshot spec outside CI.
