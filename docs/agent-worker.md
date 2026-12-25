# Working as a delegated agent

You build one task for a lead agent, who reviews and merges it. AGENTS.md applies in full; this file adds what
comes from sharing one machine with other agents and handing work back.

## Where you work

- Read-only investigation may share a checkout. Do not fetch, switch branches, install, generate files or run tests there. Use your own worktree for edits, builds, tests and other writes.
- Test data only: PGlite tests and the throwaway Postgres that `pnpm e2e` starts. The owner's database, `.env.local`,
  running containers, Gmail, dev server and production server belong to the owner.
- For implementation, use the prepared branch or create the branch the lead names. Leave a local commit. Only push if explicitly authorized, and only to your own `wip/<branch>`. A wip push runs full CI, so reserve it for a specific need before a PR. The lead opens the PR.
- Follow the [verification plan](agent-checks.md#local-verification) in the brief. Run one heavy command at a time. Full checks and browser runs take shared slots automatically.

## How you build

- **Scan shared surfaces before editing.** Use the lead’s overlap scan. Check new or changed scope and anything the scan missed. Without a scan, check open branches and PRs for the files, fixtures and budgets you will touch, including `web/lib/emails.ts`, `tests/fixtures/`, `web/tests/fixtures/` and `scripts/check-extension-size.mjs`. Tell the lead about an overlap before changing it, and leave that surface to the owning task unless the lead serialised the work. List every shared file, fixture and budget you touched in your report.
- **Fixtures use invented names.** Realistic long German company and job names are good test data.
- **UI: capture before and after screenshots at 1280 and 390 px wide, open each one, and list their absolute paths in your report.** Take them with `node scripts/shot.mjs /board --out <folder>` instead of writing a browser script. It also reports sideways overflow and console errors, and takes a web app path, an extension page (`dashboard.html#settings`) or a full URL; `--help` lists widths, theme and the rest. Use one folder for before and one for after, outside the repo. Capture during existing runs when possible. Reuse matching base evidence at the same revision, viewport and fixture. Also capture any wider width the change affects. Follow the applicable design workflow's approval step before calling a visual fix done; if a baseline changes, include the reviewed diff in the PR.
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

For read-only investigations, report the inspected revision, evidence and limits. Branch, commit, integration and verification commands below apply to implementation only.

1. Fetch `origin/master` once before final verification, unless already current from the lead’s just-completed fetch. Merge with `git merge --no-edit origin/master` if behind, never rebase. Report the base SHA. Recheck affected work after integration.
2. Run the assigned local checks on the final candidate. Use `set -o pipefail` when logging. Report pending CI separately.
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
7. Give the lead the backfill answer and any guard rationale. The lead prepares the PR body and runs preflight once.
