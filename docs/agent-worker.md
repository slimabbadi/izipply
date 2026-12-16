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
- `pnpm check`, `pnpm build` and `pnpm e2e` are isolated per worktree (own `dist`, random container names, free
  ports), so run them directly. `pnpm e2e:visual` uses a fixed browser port: run it as
  `flock /tmp/izipply-visual.lock pnpm e2e:visual`. A machine-wide lock around everything made eight agents wait
  in one queue while most cores sat idle.
- Run at most one `pnpm check` or e2e run at a time per worker; several workers share the machine, and parallel `pnpm check` runs caused PGlite setup timeouts.

## How you build

- Fixtures use invented names. Realistic long German company and job names are good test data.
- UI: take Playwright screenshots at 1280 and 390 px wide, open each one, and list their absolute paths in your report.
  Save them outside the repo.
- Bundle limits in [scripts/check-extension-size.mjs](../scripts/check-extension-size.mjs) are shared by every branch
  in flight. Trim or load lazily before raising one; a raise needs its reason in the comment beside it.
- A new migration: generate exactly one file with Drizzle. Filenames carry a timestamp, so branches adding one at the same time do not collide.
- Insert new items in sorted position and on one line in DESIGN.md's Inventory, PRODUCT.md's What syncs list and docs/USAGE.md feature lists; tests/docs-structure.test.ts checks each order and one line per item.

## Before you report

1. Merge the current `master` into your branch (`git merge --no-edit master`; never rebase). Branches built in
   parallel fail together on bundle limits and shared tests, and `master` only accepts a PR that contains its tip.
2. On that merged head: `pnpm check` exits 0, and after extension changes `pnpm build && node scripts/check-extension-size.mjs`
   exits 0. Run the e2e specs your change touches. Capture real exit codes (`set -o pipefail`).
3. Read your full diff once.
4. Any merge you make only to measure or try something, in a throwaway worktree, runs as
   `git -c rerere.enabled=false merge …`. Recorded conflict resolutions are shared by every worktree of the
   repository, and a one-sided resolution from a throwaway merge was once replayed silently into a real branch.

## Merging a train of ready PRs

The master ruleset requires a branch to be up to date with `master` plus four checks: `CI result` and the three
`PR guards` jobs. There is no merge queue, so merge several ready PRs one at a time with:

```sh
node scripts/merge-train.mjs 101 102 104
```

In order, for each PR: it skips an already merged PR, and stops if the PR is closed, a draft or has conflicts. A
branch behind `master` gets `gh pr update-branch`, then waits for the new head commit to register before it polls
`gh pr checks` every 20 s for up to 30 min until `CI result` and the three guard checks finish. A failing check or
timeout stops the whole train, prints the PR, the failing check and its link, and exits non-zero. Otherwise it runs
`gh pr merge --squash --auto` (never `--admin`) and waits until the PR's state is `MERGED` before starting the next
one. It prints one status line per step.

Add `--dry-run` to print the plan without updating branches, polling or merging.

## Report

Your final message, short and factual:

1. Branch and head SHA.
2. What changed, by file.
3. Each acceptance criterion: done or not, and the test that proves it.
4. Commands run on the merged head, with exit codes and test counts.
5. Anything unverified, any assumption, any unrelated problem you saw.
6. Every function you changed that other modules also call, with its callers and its behaviour before and after.
   Reviews treat an unlisted change to a shared function as a blocker.
7. For the PR template: the backfill answer for a new table or column, in a form the check accepts: `no`,
   `no — <why>`, or `yes, backfilled in <migration file>`. `no. <why>` fails it. Run `scripts/pr-preflight.sh <body>`
   before handing the PR back, so all three PR guards pass on the draft body.
