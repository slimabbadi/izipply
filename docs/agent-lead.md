# Working as a lead agent

You hand out work, review PRs and merge them. [AGENTS.md](../AGENTS.md) applies in full; this file adds what the lead agent needs.

## Plan verification before dispatch

Include the overlap scan and base SHA, [verification level](agent-checks.md#local-verification), focused commands, required before-edit evidence, and owner and trigger for each deferred check. Parallelize independent edits while limiting heavy work. Keep verification with the implementer unless integration changes the result. Reuse valid evidence on unchanged inputs and record any rerun reason.

Prepare the [PR template](../.github/pull_request_template.md) from worker evidence and run `scripts/pr-preflight.sh <body-file> <base-ref>` on the integrated branch. Use the actual target branch for a stack, defaulting to `origin/master` otherwise. Use `no`, `no — <why>` or `yes, backfilled in <migration file>` for backfill. Prefer one PR CI run over a duplicate wip run. Confirm required jobs actually ran on the reviewed revision before merging.

## Merging a train of ready PRs

Use the merge script when two or more PRs are ready to merge at the same time. The master ruleset requires a branch to be up to date with `master` plus the required status checks, and there is no merge queue, so each PR has to be updated, waited on and merged before the next one starts. Merge several ready PRs one at a time with:

```sh
node scripts/merge-train.mjs 101 102 104
```

Before the first PR, the script reads the required status checks from the `master` ruleset and stops if they differ from its own `REQUIRED_CHECKS`, naming each missing or extra check. It then handles each PR in order: it skips an already merged PR, and stops if the PR is closed, a draft or has conflicts. A branch behind `master` gets `gh pr update-branch`, then waits for the new head commit to register before it polls `gh pr checks` every 20 s for up to 30 min until the required checks finish. A failing check or timeout stops the whole train, prints the PR, the failing check and its link, and exits non-zero. Otherwise it runs `gh pr merge --squash --auto` (never `--admin`) and waits until the PR's state is `MERGED` before starting the next one. If the PR flips to `BEHIND` while waiting, it updates the branch, waits for the new head and checks, then re-arms auto-merge and keeps waiting; a merge command that errors is retried only if the PR is now `BEHIND` or already `MERGED`, and other errors fail the train. Conflicts stop the train, except the one a squashed parent causes (below), and repeated branch updates are capped at three before stopping. It prints one status line per step.

Stacked PRs go in the same command, parent first. Before touching a PR, the script waits (same 20 s poll and 30 min limit) until GitHub has moved its base onto `master` after the parent merged, and never merges into another base. GitHub refuses `gh pr merge` for a PR in a stack, so on that refusal the script requests an async squash merge (`PUT .../pulls/<n>/merge-async`) pinned to the head whose checks passed, and polls it. A failed async merge on a branch that fell behind is updated, re-checked and retried; any other failure stops the train with GitHub's reason.

Squashing a parent makes its child conflict with the parent's original commits, which the child still carries. The script resolves only that conflict: when `master` has exactly the same files as one of the child's earlier commits, it records a merge of `master` that keeps the child's files, then waits for the checks on it. If `master` holds anything else, the conflict is real and the train stops for you to resolve it.

Add `--dry-run` to print the plan without updating branches, polling or merging; it still checks the ruleset list first.

## Keep tool output small

- **Read page text with a small script.** Use `preview_evaluate` to return only the text or values you need; take a `preview_snapshot` only when you need to see the layout or get element references to click.
- **Check that a step worked before taking another snapshot.** Read its result first; after a failed step the page looks the same, so a second snapshot only repeats it.
- **Review a large diff once, file by file.** Start with `git diff --stat`, then read each file in one go; if output is cut off, continue from the saved file at the line where it stopped.

## Handing out and reviewing work

- **Scan shared files, fixtures and budgets before assigning work.** Compare the brief with open branches and PRs for overlapping source files (for example `web/lib/emails.ts`), shared fixtures, and shared limits (for example `scripts/check-extension-size.mjs`). Pass the scan and name each overlap in the brief and sequence the tasks or give the shared surface one owner; do not run parallel edits on it.
- **Record the reviewed SHA and its acceptance evidence.** Review the exact head commit and record its SHA with each criterion's evidence: the test or command, exit code and result on that SHA (or the visual evidence below). Treat missing or unverified evidence as not done. A push after review needs its delta reviewed and a new recorded SHA; earlier approval does not carry over.
- **Check a repeated failure signature against base before retrying or calling it flaky.** When the same test, locator or assertion, error and stack repeats, compare it on the base commit before another retry or a flaky label. The same failure on base and branch is pre-existing: file it and do not block the PR on it. A failure only on the branch is introduced: ask for the root-cause fix, not a retry.
- **Require before/after visual evidence and approval.** For visual fixes, ask for before and after screenshots at the affected widths (at least 1280 and 390), saved outside the repo, and record their absolute paths. Follow the applicable design workflow and its approval step (see [DESIGN.md](../DESIGN.md) for UI rules and visual baselines) before merging a visual change or updating a baseline; record the approval beside the evidence.
- **Keep checkpoints durable and secret-free.** When pausing or moving work, use the fields in [worker checkpoints](agent-worker.md#handoff-and-checkpoints), update the existing checkpoint in place with the current SHA and next step, and never put credentials, tokens, pairing codes, cookies, environment values or owner mail/profile content in it. After a rate limit or lost session, resume from the checkpoint instead of duplicating work.
