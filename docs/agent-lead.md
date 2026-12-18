# Working as a lead agent

You hand out work, review PRs and merge them. [AGENTS.md](../AGENTS.md) applies in full; this file adds what the lead agent needs.

## Merging a train of ready PRs

Use the merge script when two or more PRs are ready to merge at the same time. The master ruleset requires a branch to be up to date with `master` plus the required status checks, and there is no merge queue, so each PR has to be updated, waited on and merged before the next one starts. Merge several ready PRs one at a time with:

```sh
node scripts/merge-train.mjs 101 102 104
```

Before the first PR, the script reads the required status checks from the `master` ruleset and stops if they differ from its own `REQUIRED_CHECKS`, naming each missing or extra check. It then handles each PR in order: it skips an already merged PR, and stops if the PR is closed, a draft or has conflicts. A branch behind `master` gets `gh pr update-branch`, then waits for the new head commit to register before it polls `gh pr checks` every 20 s for up to 30 min until the required checks finish. A failing check or timeout stops the whole train, prints the PR, the failing check and its link, and exits non-zero. Otherwise it runs `gh pr merge --squash --auto` (never `--admin`) and waits until the PR's state is `MERGED` before starting the next one. If the PR flips to `BEHIND` while waiting, it updates the branch, waits for the new head and checks, then re-arms auto-merge and keeps waiting; a merge command that errors is retried only if the PR is now `BEHIND` or already `MERGED`, and other errors fail the train. Conflicts stop the train and repeated branch updates are capped at three before stopping. It prints one status line per step.

Add `--dry-run` to print the plan without updating branches, polling or merging; it still checks the ruleset list first.

## Keep tool output small

- **Read page text with a small script.** Use `preview_evaluate` to return only the text or values you need; take a `preview_snapshot` only when you need to see the layout or get element references to click.
- **Check that a step worked before taking another snapshot.** Read its result first; after a failed step the page looks the same, so a second snapshot only repeats it.
- **Review a large diff once, file by file.** Start with `git diff --stat`, then read each file in one go; if output is cut off, continue from the saved file at the line where it stopped.
