# Orchestrator status CLI

`scripts/orchestrator-status.mjs` is a small, read-only progress view for a delegated batch. It prints one row per issue with the worker state, review, CI and merge status, then lists only blockers, overlaps and problems that need attention.

```bash
node scripts/orchestrator-status.mjs --checkpoint batch.json
node scripts/orchestrator-status.mjs --checkpoint batch.json --json
node scripts/orchestrator-status.mjs --checkpoint - --json < batch.json
```

## What it reads

- **GitHub metadata** comes from read-only `gh` commands:
  - `gh issue view <n> --json number,title,state,stateReason,url`
  - `gh pr view <n> --json number,title,state,isDraft,mergeable,mergeStateStatus,mergedAt,reviewDecision,reviews,statusCheckRollup,url`
- **Worker status, dependencies and file ownership** come only from the explicit checkpoint JSON passed with `--checkpoint`. The command never reads the T3 database, opens a hosted dashboard or writes GitHub state. T3's public CLI has no documented batch worker/dependency graph, so a portable checkpoint is the input for that state.
- **Unknowns stay unknown.** Missing worker status defaults to `unknown`, missing jobs or PRs show `—` in text and `null`/`unknown` in JSON, and a missing dependency reference is reported as `unknown` rather than assumed done.

The checkpoint is not a second source of truth for GitHub fields. Issue state, PR state, review, CI and merge fields belong only in GitHub: unknown checkpoint fields are rejected rather than ignored.

## Checkpoint format

```json
{
  "version": 1,
  "batch": "retro-2026-12",
  "generatedAt": "2026-12-18T18:00:00Z",
  "items": [
    {
      "issue": 166,
      "pr": 181,
      "worker": "batch-1-onboarding",
      "workerStatus": "complete",
      "branch": "feat/issue-166-onboarding",
      "commit": "a18b055",
      "files": ["src/entrypoints/dashboard/App.tsx", "web/app/onboarding.tsx"],
      "dependsOn": [],
      "nextAction": "Review PR #181",
      "lastVerified": "pnpm check passed"
    },
    {
      "issue": 170,
      "pr": 190,
      "worker": "batch-4-home-widgets",
      "workerStatus": "running",
      "branch": "feat/issue-170-home-widgets",
      "files": ["src/lib/home-widgets.ts"],
      "dependsOn": [166],
      "nextAction": "Wait for review on PR #190"
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `version` | yes | Must be `1`. |
| `batch` | no | Label shown in the heading. |
| `generatedAt` | no | ISO 8601 time the checkpoint was written. |
| `items` | yes | Non-empty array, one entry per issue, unique `issue`. |
| `items[].issue` | yes | Positive issue number. |
| `items[].pr` | no | Positive PR number or `null`/omitted when no PR is mapped. |
| `items[].worker` | no | Worker or branch label kept in JSON. |
| `items[].workerStatus` | no | `pending`, `running`, `complete`, `blocked`, `failed` or `unknown` (default `unknown`). |
| `items[].branch` | no | Branch name. |
| `items[].commit` | no | Checkpoint commit SHA. |
| `items[].files` | no | Repo-relative paths; shared paths produce overlap warnings. |
| `items[].dependsOn` | no | Issue numbers this item waits on. Missing referenced items stay `unknown`. |
| `items[].nextAction` | no | Next executable step kept in JSON. |
| `items[].lastVerified` | no | Last verification evidence kept in JSON. |

Unknown top-level or item fields are errors so a typo such as `dependOn` cannot silently drop dependency state. Keep secrets out of checkpoints: no tokens, keys, cookies or owner data. The CLI only reads public GitHub metadata and shows it in your terminal.

## Derived status rules

- **Issue:** `open` or `closed`; `stateReason` distinguishes `completed` from `not-planned`.
- **Review:** GitHub's `reviewDecision` wins: `APPROVED` -> `approved`, `CHANGES_REQUESTED` -> `changes-requested`, `REVIEW_REQUIRED` -> `pending`. When the decision is empty, submitted reviews are used: the latest decision per reviewer counts, with any `CHANGES_REQUESTED` winning, otherwise any `APPROVED`, otherwise comments -> `commented`, else `unknown`. A merged PR without review evidence is not guessed as approved.
- **CI:** uses the latest check per name from `statusCheckRollup` (newest timestamp wins). Any failed check -> `failed`; otherwise pending -> `pending`; all successful/neutral/skipped -> `passed`; no checks or an unrecognized state -> `unknown`.
- **Merge:** `MERGED` -> `merged`; `CLOSED` -> `closed`; open conflicting/dirty PR -> `conflicts`; draft PR -> `draft`; behind PR -> `behind`; other open PR -> `open`; unknown state -> `unknown`.
- **Dependencies:** a dependency is satisfied when the referenced checkpoint item's PR is merged or its issue is closed as `completed`; `not-planned`, open/closed-unmerged or missing references are not satisfied and appear under `Blocked`.
- **Overlaps:** items sharing a normalized repo-relative path are paired in `overlaps` and their `overlapsWith` lists.
- **Attention sections:** stalled branches are open PRs marked `conflicts` or `behind`; outstanding approvals are open/draft/conflicting/behind PRs whose review is not `approved`; repeated CI failures are the same failing check name on at least two mapped PRs; read errors are listed per issue and source.

## Output and exit codes

Text output is a compact table followed by only the non-empty attention sections:

```text
Batch: retro-2026-12 — 2 items, checkpoint 2026-12-18T18:00:00Z
ISSUE  PR    WORKER    REVIEW    CI       MERGE   TITLE
#166   #181  Complete  Approved  Passed   Merged  Improve first-run onboarding experience in extension and we…
#170   #190  Running   Pending   Pending  Open    Default Home widgets

Outstanding approvals:
- #170 (PR #190) — Pending
```

`--json` prints the same report as JSON: `items` with `issue`, `pr`, `worker`, `review`, `ci`, `merge`, `files`, `dependencies`, `blockedBy`, `overlapsWith`, `nextAction`, `lastVerified` and `errors`, plus top-level `overlaps`, `blocked`, `outstandingApprovals`, `stalledBranches`, `repeatedCiFailures`, `errors`, `ok` and `exitCode`.

Exit codes:

- `0`: all requested GitHub reads succeeded. The batch may still have unknowns, blockers or outstanding approvals; the command is observational, not a gate.
- `1`: at least one GitHub read failed. Partial output and the error messages are still printed.
- `2`: invalid CLI arguments or an invalid/unreadable checkpoint; nothing is queried.
