# Optional ProLife import

An owner-triggered review of one Scout batch, off by default. Opening a batch makes no
database writes; each change needs the owner's own decision. No background polling,
webhook, GitHub writes, automatic backfill or new extension fields. The code is in
[web/lib/prolife/](../web/lib/prolife), setup in [DEPLOY.md](../web/DEPLOY.md#connect-a-private-prolife-repository).

Producer contract v1, as implemented: `issue` and `batch` are issue numbers. An application
counts as sent only when `preparation` is `submitted` and `submittedAt`, `resumeCommit` and
`resumeSha256` are all set. The claim sets the last two before sending, so they prove nothing
alone. `artifacts.resume` is relative to the manifest's folder. Batches labelled `scout:history`
are left out: they have no manifest and say their PDFs are not proven submission copies.

## Trust boundaries

- Use one configured private repository. Keep its name and installation details in
  private deployment configuration. The token is a fine-grained one limited to that
  repository, with read-only issues and contents. A GitHub App would give short-lived
  credentials, at the cost of an app and private key to run for one reader.
  Never reuse Google, Gmail, browser pairing or MCP credentials.
- Require the verified Google owner for every preview, decision and PDF request.
  [Web auth](../web/lib/auth.ts) also treats demo and development bypass sessions
  as owners. Disable this integration there and on public deployments. Reject
  unauthenticated requests before contacting GitHub. On disconnect, stop reads,
  invalidate outstanding previews and leave accepted jobs alone.
- [Remote MCP](../web/mcp/http.ts) accepts an MCP device token and queues
  suggestions. [Local stdio](../web/MCP.md) can write after client confirmation.
  Neither grants import authority. Keep source records out of both, including
  bulk acceptance of remote suggestions.
- Follow the [product privacy rules](../PRODUCT.md). Before enabling reads, explain
  that the private server will receive selected GitHub data and, on demand, résumé
  bytes. Require explicit approval for that transfer. Never upload local extension
  résumés. Exclude raw manifests, private identifiers, paths, hashes and documents
  from sync, backups, logs, analytics, model inputs and MCP. Accepted ordinary job
  fields retain their existing visibility, including sync and job search.

## Read one batch

1. Read the selected parent and paginate its native sub-issues, including closed
   children. Reject foreign repositories, pull requests and mismatched parents.
   Use the configured repository and child issue number as the stable key. The
   batch, company slug, URLs and labels can change. Never create a job for a parent.
2. Resolve `outputs` once to a commit. At that snapshot find exactly one
   `applications/{issue}-{company-slug}/application.json` per child. Check
   `schemaVersion: 1`, issue, batch, types and bounds against ProLife's
   `SCOUT_CONTRACT.md`. A missing manifest means unavailable. Quarantine duplicates,
   unsupported versions and mismatches. Never infer fields from issue prose.
3. Treat issue text, manifest strings and paths as untrusted. Reject secrets,
   sensitive answers and unexpected fields. Allow only public posting links with
   safe schemes and no embedded credentials or private query values. Never fetch
   sourceUrl or applyUrl. Limit response sizes, pages and request time. Cancel on
   abort and surface rate limits or access loss without interpreting a partial
   result as a deletion.
4. Show `prep:*` and `recruitment:*` independently. Neither labels, closed issues,
   generated documents nor a filled form prove submission. Only an explicit
   producer-confirmed submission with valid `submittedAt`, `resumeCommit` and
   `resumeSha256` can offer Applied. A partial or contradictory record requires
   review. Never substitute the time of import.

### Exact submitted résumé

Resolve the clean PDF from the contract's relative artifact path within that
application directory. Reject absolute paths, traversal, encoded separators,
symlinks and external targets. Read a bounded regular blob from the configured
repository at the full immutable `submission.resumeCommit`. Never substitute the
manifest snapshot, branch tip, latest build or annotated copy. Verify PDF content
and SHA-256 over the original bytes against `submission.resumeSha256` before
serving an owner-only attachment with private, no-store caching. Discard bytes
after use. On failure report unavailable and return no file. The digest checks
integrity against the manifest. It cannot authenticate the submitter.

## Reconcile on owner acceptance

The [schema](../web/lib/db/schema.ts) has a shared text job ID, revision,
status events and deletion markers. Keep that ID stable. Reserve `jobAliases`
for [sync](../web/lib/sync-jobs.ts) and [backup](../web/lib/jobs/backup.ts)
identities. `prolife_records` maps a source key to one job and the digest of the evidence
last accepted. A row without a job is a dismissal, so unchanged evidence stays dismissed.
The table starts empty. Links are never inferred for historical jobs.

| Situation | Owner sees and can do |
| --- | --- |
| Valid preparation only | Preview or explicitly save as `saved`, with no applied date or event. |
| Confirmed submission, no match | Review adding as `applied`. Use the submitted instant for both `appliedAt` and the applied event. |
| Possible existing job | Show all posting URL and company/title candidates, including jobs created from Gmail. Require explicit linking. Allow a distinct repeat application only where existing duplicate rules permit it. |
| Already linked | Unchanged evidence is a no-op. The producer freezes vacancy fields, so none are copied over later. Linking alone changes no job fields. Offer Applied separately only for saved or filled jobs. |
| Owner corrected a date, undid a transition, closed as no response or progressed further | Preserve the decision and history. Show conflicting evidence for manual review. Never replay a previous acceptance. |
| Trashed or erased | Suppress the linked key. Only normal owner restore can reopen a trashed job. Never recreate an erased job. |
| Issue moved, closed, missing or inaccessible | Keep accepted data and links. Report the discrepancy. Never delete or withdraw. |

Map company, role → title, location and a reviewed sourceUrl → url through the
[existing job writer](../web/lib/jobs/write.ts), which derives urlKey and source.
Keep applyUrl preview-only. Map workMode only to supported arrangement values.
Keep language, fit, preparation, labels and artifact metadata out of notes and tags.

Re-read source evidence before acceptance, outside the database transaction.
Invalidate the preview if it changed. Inside [writeJobs](../web/lib/jobs/internal.ts),
resolve aliases, recheck the link, target revision, deletion markers and duplicates.
If the candidate set changed or `addJob` returns an unexpected existing job,
roll back and refresh. Commit the link, approved fields and history together.
Return the operation result. A concurrent retry must produce one link and one event.

Keep [Gmail](../web/lib/emails.ts) independent. Found applications still require
`addFoundJob`, pending replies still require owner acceptance via `acceptEmail`
or the existing bulk flow. Import never files mail, marks it seen or clears
no-response state. If a future action touches both, take `writeJobs` before
email locks and test rollback of both sides.

[Purge handling](../web/lib/purge-jobs.ts) clears the evidence digest and keeps the source key
for a linked tombstone. The key is GitHub's numeric repository ID and the issue number, which
name nobody without access to the repository, so no keyed digest or secret rotation is needed.
An erased job without a prior link cannot be identified from its wiped fields.
Do not promise historical dedupe or enable unattended recreation. Document the
same limit for a fresh database restored from an export without links.

## The review desk

A second, separate connection. It goes beyond the read-only import above: the owner's answers and résumé bytes pass
through the izipply server, and decisions travel back. The owner has to approve that before real data is connected.

The browser talks to izipply, and izipply's server talks to the desk on the owner's computer over the tailnet. The
browser never sees the desk's address or token. The desk's own database is the only store and holds every state rule;
izipply has no table, cache or log of it.

- [desk-config.ts](../web/lib/prolife/desk-config.ts) switches it on, and refuses plain http outside Tailscale.
- [The read route](../web/app/api/prolife/desk/[...path]/route.ts) checks the owner first, then rebuilds one of a few
  addresses from numbers. [desk-contract.ts](../web/lib/prolife/desk-contract.ts) drops every field the page doesn't show.
- [desk-actions.ts](../web/lib/desk-actions.ts) is the only way to send a decision. A test fails when anything but the
  page imports it.
- [desk.ts](../web/lib/prolife/desk.ts) limits time and size, follows no redirect and sends a decision once. It tells
  "never sent" (no connection was made) from "unknown" (a timeout, a dropped connection, an unreadable answer).
- Postings and replies are untrusted: text nodes only, `http` and `https` links only.

## Verification

[desk.test.ts](../web/tests/desk.test.ts) covers the desk connection over real HTTP against a fake desk;
[desk-page.test.ts](../web/tests/desk-page.test.ts) covers the page.

[prolife.test.ts](../web/tests/prolife.test.ts) covers reading, trust and the PDF against a fake GitHub;
[data/prolife.test.ts](../web/tests/data/prolife.test.ts) covers decisions, races, Trash, erase, sync and export.
No real v1 batch existed when this was built, so check the first one by hand before relying on it.

Synthetic reconciliation cases below describe inputs after validation, independent
of the wire format. All numbers and names are invented.

| Input in example/scout, batch 400 | Expected result |
| --- | --- |
| Child 401, Paper Kestrel, Designer, ready PDF and an applied label, no submission | Zero applied jobs. |
| Child 401 later confirmed, owner accepts twice, slug changes | One job, one applied event at submittedAt. |
| Child 402, same company and role, different URL | Review candidates, no silent merge. |
| Gmail rejection accepted between preview and acceptance for 401 | Stale preview refused, rejection preserved. |
| Child 401 replayed after permanent erase | Suppressed, zero new jobs. |
| Branch PDF differs from pinned PDF | Serve only verified pinned bytes. One altered byte at the pinned commit blocks download. |
| Demo viewer, MCP token or disconnected owner retries an old preview | No GitHub request or job write. |
