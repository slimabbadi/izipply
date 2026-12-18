# Working as a delegated agent

You build one task for a lead agent, who reviews and merges it. AGENTS.md applies in full; this file adds what
comes from sharing one machine with other agents and handing work back.

## Where you work

- Your own git worktree only. Several agents run at once, each in its own; the owner's main checkout is not yours.
- Test data only: PGlite tests and the throwaway Postgres that `pnpm e2e` starts. The owner's database, `.env.local`,
  running containers, Gmail, dev server and production server belong to the owner.
- Create the branch your brief names from your current commit, and commit there. Push only to `wip/<your-branch>`
  (for example `git push origin HEAD:wip/feat/home-dashboard` for branch `feat/home-dashboard`), never to any other ref, and never force-push someone else's wip
  branch.
- A wip branch runs the full CI pipeline before a PR exists; a newer push to the same branch cancels the older run.
  Read results with `gh run list --branch wip/<branch>` and `gh run view <id> --log-failed`. You still never open a
  PR; the lead opens it from the real branch.
- Run e2e locally only if the brief says so; otherwise rely on the wip run.
- `pnpm check`, `pnpm build`, `pnpm e2e` and `pnpm e2e:visual` are isolated per worktree (own `dist`, random container
  names, free ports). Both `pnpm e2e` and `pnpm e2e:visual` acquire a slot from `scripts/heavy-lock.mjs` automatically,
  so run them directly without an extra lock.
- Run at most one `pnpm check` or e2e run at a time per worker; several workers share the machine, and parallel `pnpm check` runs caused PGlite setup timeouts.

## How you build

- **Scan shared surfaces before editing.** Check open branches and PRs for the files, fixtures and budgets you will touch, including `web/lib/home-layout.ts`, `tests/fixtures/`, `web/tests/fixtures/` and `scripts/check-extension-size.mjs`. Tell the lead about an overlap before changing it, and leave that surface to the owning task unless the lead serialised the work. List every shared file, fixture and budget you touched in your report.
- **Fixtures use invented names.** Realistic long German company and job names are good test data.
- **UI: capture before and after screenshots at 1280 and 390 px wide, open each one, and list their absolute paths in your report.** Save them outside the repo. Also capture any wider width the change affects. Follow the applicable design workflow's approval step before calling a visual fix done; if a baseline changes, include the reviewed diff in the PR.
- **Compare a repeated failure signature with base before retrying.** When the same test, locator or assertion, error and stack repeats, compare it on the base commit (in a throwaway worktree if needed) before retrying or calling it flaky. If it fails the same way on base, report it as pre-existing with that run. If only your branch fails, fix the root cause instead of retrying. Call a test flaky only with evidence of the same test both passing and failing, not one repeated failure.
- Bundle limits in [scripts/check-extension-size.mjs](../scripts/check-extension-size.mjs) are shared by every branch
  in flight. Trim or load lazily before raising one; a raise needs its reason in the comment beside it.
- A new migration: generate exactly one file with Drizzle. Filenames carry a timestamp, so SQL files do not collide,
  but `drizzle-kit generate` still appends a sequential `idx` to `web/drizzle/meta/_journal.json` and chains snapshot
  `prevId`s. Keep at most one migration-adding PR in flight; if `origin/master` lands a migration first, merge
  `origin/master`, drop your branch's migration/snapshot/journal entry and re-run `drizzle-kit generate` rather than
  hand-merging `_journal.json`.
- Insert new items in sorted position and on one line in DESIGN.md's Inventory, PRODUCT.md's What syncs list and docs/USAGE.md feature lists; tests/docs-structure.test.ts checks each order and one line per item.

## Handoff and checkpoints

When pausing, handing off, or resuming after a provider rate limit or lost session, update one durable checkpoint in the thread or PR with:

1. Issue and branch, current head SHA, and whether it is pushed.
2. Acceptance criteria: done or not, and the evidence on that SHA (test/command, exit code, result; visual paths and approval).
3. Shared files, fixtures and budgets touched or reserved, open decisions, and the next step.
4. Any running command, last failure signature and its base comparison.

Keep secrets and owner data out of checkpoints: no tokens, credentials, pairing codes, cookies, environment values, or mail/profile/résumé content. Name where a secret is configured instead. Resume from the latest SHA and evidence rather than redoing verified work.

## Before you report

1. Fetch and merge the current `origin/master` into your branch (`git fetch origin master && git merge --no-edit origin/master`;
   never rebase). Local `master` falls behind while other PRs merge, and `scripts/pr-preflight.sh` diffs against `origin/master`.
   Branches built in parallel fail together on bundle limits and shared tests, and `master` only accepts a PR that contains its tip.
2. On that merged head: `pnpm check` exits 0, and after extension changes `pnpm build && node scripts/check-extension-size.mjs`
   exits 0. Run the e2e specs your change touches. Capture real exit codes (`set -o pipefail`).
3. Read your full diff once.
4. Any merge you make only to measure or try something, in a throwaway worktree, runs as
   `git -c rerere.enabled=false merge …`. Recorded conflict resolutions are shared by every worktree of the
   repository, and a one-sided resolution from a throwaway merge was once replayed silently into a real branch.

## Report

Your final message, short and factual:

1. Branch and head SHA.
2. What changed, by file, including every shared file, fixture and budget touched.
3. Each acceptance criterion: done or not, and the evidence that proves it on the reported head SHA (test or command, exit code, result; visual paths and approval). Mark anything unverified as not done.
4. Commands run on the merged head, with exit codes and test counts.
5. Anything unverified, any assumption, any unrelated problem you saw, and the latest checkpoint if the work changed hands.
6. Every function you changed that other modules also call, with its callers and its behaviour before and after.
   Reviews treat an unlisted change to a shared function as a blocker.
7. The PR template filled in, including the verification table and, for a new table or column, the backfill answer in
   a form the check accepts: `no`, `no — <why>`, or `yes, backfilled in <migration file>`. `no. <why>` fails it.
   Run `scripts/pr-preflight.sh <body>` before handing the PR back, so all three PR guards pass on the draft body.
