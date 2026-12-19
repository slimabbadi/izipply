# Deployment credentials

This is the repository-owned inventory of credentials used to publish and deploy izipply. It holds
only non-secret metadata: names, holders, scopes, expiry dates and where the evidence lives. Never
write a token, key, password, cookie or secret value here or in the inventory file.

The machine-readable inventory is [deploy/credentials.json](../deploy/credentials.json). A scheduled
workflow, [.github/workflows/credential-reminders.yml](../.github/workflows/credential-reminders.yml),
runs `scripts/credential-reminders.mjs` daily to remind the owner before a dated credential expires.

## Inventory

| Id | Credential | Holder / scope | Status | Expires (UTC) | Evidence |
| --- | --- | --- | --- | --- | --- |
| `vercel-demo-token` | `VERCEL_TOKEN` | GitHub environment `vercel-demo`; Vercel project for demo.izipply.com | active | 2027-12-17 | [web/DEPLOY.md](../web/DEPLOY.md), [release.yml](../.github/workflows/release.yml) |
| `vercel-site-token` | `VERCEL_TOKEN` | GitHub environment `vercel-site`; Vercel project for izipply.com | active | 2027-12-17 | [web/DEPLOY.md](../web/DEPLOY.md), [release.yml](../.github/workflows/release.yml) |
| `github-release-izipply-demo` | `github-release-izipply-demo` | Vercel account; obsolete demo release token | revocation unconfirmed | not dated | historical setup record |

Repository metadata was checked on 2026-12-18. The two active token expiry dates come from
[web/DEPLOY.md](../web/DEPLOY.md), which records the project-scoped tokens created for the release
workflow. Repository metadata cannot query Vercel, so the live token list, expiry dates, project
scopes and whether the obsolete token still exists need the owner's external confirmation.

The obsolete `github-release-izipply-demo` value was lost after creation and its revocation is
unconfirmed. It has no reliable expiry date, so it is not part of the dated reminder; it stays in the
inventory until the owner confirms its removal from Vercel. Its action is to check Vercel Account
Settings → Tokens, revoke it if it is still listed, then record the result here and in
`deploy/credentials.json` (for example status `revoked` and the confirmation date, or remove the row
once it is confirmed gone).

## Rotating a Vercel release token

Do each environment separately (`vercel-demo` for demo.izipply.com, `vercel-site` for izipply.com).
The reminder issue starts 30 days before expiry and repeats daily while the credential is inside
the window.

1. In Vercel open **Account Settings → Tokens** and create a new token with the single matching
   project as scope and a new expiry date. Copy the value immediately; Vercel shows it once.
2. In GitHub open **Settings → Environments → `vercel-demo`** (or `vercel-site`) → **Environment
   secrets** and replace `VERCEL_TOKEN`. Keep the environment restricted to `v*` tags. Update
   `VERCEL_ORG_ID` or `VERCEL_PROJECT_ID` variables only if the project or organization changed;
   those are non-secret identifiers, not credentials.
3. Verify before revoking the old token:
   - Check that the environment secret exists with the new value (GitHub does not show secret
     values again).
   - On the next `v*` release tag, or by rerunning the failed `vercel` job during a release, confirm
     the deploy job for that environment passes in the Release workflow.
   - Run `node scripts/site-watch.mjs` and confirm the public site and demo checks are healthy.
4. Revoke the old token in Vercel **Account Settings → Tokens** once the new release has deployed
   successfully.
5. Update `expiresOn` and `evidence` in [deploy/credentials.json](../deploy/credentials.json) and the
   date in this document in the same change. The next scheduled reminder run then finds nothing in
   the 30-day window and closes its open issue.

## Verification checklist

Confirm these externally in GitHub and Vercel; the repository cannot see secret values or live
token metadata:

- GitHub **Settings → Environments → `vercel-demo`** and **`vercel-site`**: each environment has a
  `VERCEL_TOKEN` secret and is limited to `v*` tags
  ([release.yml](../.github/workflows/release.yml) reads those environments for the `vercel` job).
- Vercel **Account Settings → Tokens**: exactly the expected active tokens exist, each scoped to
  its one project, with the recorded expiry dates; `github-release-izipply-demo` is absent or
  revoked.
- The latest Release workflow `vercel` job for both environments passed, and `site-watch.mjs`
  reports both sites healthy.
- Any change to names, holders, scopes, expiry dates or status is reflected in both this document
  and [deploy/credentials.json](../deploy/credentials.json).

## Reminder behaviour

[scripts/credential-reminders.mjs](../scripts/credential-reminders.mjs) reads
`deploy/credentials.json` and compares each active dated entry's UTC calendar day against the current
UTC day. Entries with another status are skipped even if they retain an expiry date. A credential is
due when it expires in 30 days or fewer, including its expiry day and after it has expired. The
workflow keeps one issue titled **Deployment credentials need rotation**, marked in its body and
authored by the GitHub Actions bot (`app/github-actions` as emitted by `gh issue list --json
author`; legacy `github-actions[bot]` is also accepted) with the bot flag set. Issues without the
exact title, marker, bot login and bot flag are never edited, closed or reopened. It creates the
issue when needed, edits and reopens the same issue on later runs, closes extra managed duplicate
issues, and comments on and closes the issue when nothing is due. Runs never comment with a new
reminder each day.

## Not tracked here

- `GITHUB_TOKEN` is issued by GitHub for each workflow run and needs no manual rotation.
- `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` are non-secret GitHub environment variables, not
  credentials.
- Self-hosted runtime secrets (`.env` values such as `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`,
  `GOOGLE_CLIENT_SECRET` and `TUNNEL_TOKEN`, the Pub/Sub key file, the R2 rclone token, the backup
  age key, optional model API keys and monitoring URLs) are owner-managed and have no repository
  expiry dates. Their setup, backup and rotation-on-loss guidance lives in
  [web/DEPLOY.md](../web/DEPLOY.md), [docs/MONITORING.md](MONITORING.md) and
  [web/.env.example](../web/.env.example).
