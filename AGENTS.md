> **Installing izipply for someone?** If you were asked to install izipply for a person rather than change its code, follow [SETUP-AGENT.md](SETUP-AGENT.md). **Changing the code?** Read on.

# izipply

- Delegated worker? Read [docs/agent-worker.md](docs/agent-worker.md) before you start.
- Leading: reviewing, merging or releasing? Read [docs/agent-lead.md](docs/agent-lead.md).
- Read [PRODUCT.md](PRODUCT.md) for owner confirmation, Gmail, and sync constraints. Read [DESIGN.md](DESIGN.md) before UI work.
- Choose [local verification](docs/agent-checks.md#local-verification) by change risk before starting.
- Before changing `web/lib/demo/**`, read [How the hosting behaves](web/DEPLOY.md#how-the-hosting-behaves) and run [scripts/demo-freeze-check.sh](scripts/demo-freeze-check.sh).
- Reuse a component or class from the [Inventory](docs/design-inventory.md) before making a new one. Search it for the element you need instead of reading it whole. Add any new shared component or class to it in the same PR (`tests/design-inventory.test.ts` fails otherwise).
- Use SQL counts for badges, and select only the columns a list or batch consumes. Pin important query counts in the files in [web/tests/data/](web/tests/data). For growing tables or new indexes, follow [queries and migrations](docs/agent-checks.md#queries-and-migrations).
- Use `writeJobs` before taking email row locks when one owner action writes both jobs and emails. Check rollback on a failing write so the board and inbox commit together.
- Handle background promise failures where the work is launched. Release timers, listeners and connections on error, cancellation and abort to keep retries bounded.
- `pnpm lint` (type-aware ESLint, run by `pnpm check`) enforces the project's code rules in [eslint-rules/](eslint-rules); each error names its fix. Two it can't name: end fire-and-forget work with `.catch(handler)` or `launch(what, work)` from [src/lib/tasks.ts](src/lib/tasks.ts) and show an error where the user started the action, and build day timestamps with `dayMoment` ([web/lib/dates.ts](web/lib/dates.ts)) or `calendarDay` ([src/lib/calendar-day.ts](src/lib/calendar-day.ts)). Where discarding or showing is right, add `// eslint-disable-next-line <rule> -- <why>`.

## Before you open a PR

Before opening a PR or changing tests, data, sync, migrations, CI, visual baselines or the extension bundle, read [Agent checks and PR procedures](docs/agent-checks.md).

- Fill in the [PR template](.github/pull_request_template.md); `Closes #N` needs every criterion marked done, else `Refs #N`.
- Change only the surface a criterion names, and state before and after behaviour for shared paths.
- Undo or restore only what your action changed. Never overwrite input the owner made since.
- Implement every lifecycle end the spec names (navigation, abort, error) and test each.
- Build results from the operation's return value, not from stored status fields.
- Write at least one adversarial test per criterion. Never pin a behaviour change nobody asked for. Back every code comment and PR claim about behaviour with a test on the production path.
- New data: list every place it enters and leaves (sync push and pull, export, import, sanitizers on every write path, soft delete and undelete) and cover each; follow [new data and sync](docs/agent-checks.md#new-data-and-sync) for backfills, contract tests and compatibility.
- Jobs are soft-deleted (`markDeleted`). Test delete behaviour through the production path, never a hard `DELETE`.
- If the spec assumes something that does not exist, or would send new data to the server, stop and report.
