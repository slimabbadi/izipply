# Agent checks and PR procedures

Conditional verification and PR details referenced from [AGENTS.md](../AGENTS.md). Read the sections a change triggers before editing.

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
- Keep [e2e/global-setup.ts](../e2e/global-setup.ts) to a single Postgres container and a single Next dev server; never add another long-running server to global setup (spawn one-off servers inside the single spec that needs them).
- Every workflow must define top-level `concurrency` (with `cancel-in-progress` gated on `pull_request`, never cancelling `master` or release runs), every non-reusable job must set `timeout-minutes`, every `actions/setup-node` step must enable caching (`cache: pnpm`), and expensive jobs (E2E, Docker builds, CodeQL, OSV) must use path filters on PRs where safe. [scripts/check-workflows.mjs](../scripts/check-workflows.mjs) enforces the structural rules in `pnpm check` and CI.
- Measure before and after any CI change (per-job median/p90 from `gh run view --json jobs`, plus at least one warm-cache PR run) and include the numbers in the PR body.
- Visual regression baselines run in CI and through `pnpm e2e:visual` (Docker); regenerate them with `pnpm e2e:visual:update`. Local `pnpm e2e` skips the screenshot spec outside CI.
