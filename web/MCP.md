# izipply MCP server

An [MCP](https://modelcontextprotocol.io) server that lets an MCP client search and read jobs, and
add, edit or soft-delete one, through the same domain functions, transactions and revision checks as
the web app. It runs two ways, with the same five tools but different approval:

- **Remote**, over Streamable HTTP at `/api/mcp` on your izipply web app, authenticated by a device
  token. No write changes a job: it waits under **Agent suggestions** on Home until you accept it.
  See [Remote access](#remote-access-apimcp) and [Approval queue](#approval-queue-remote).
- **Local**, over **stdio**, described next. It asks you in the MCP client and writes at once. See
  [Confirmation in the client](#confirmation-in-the-client-stdio). It opens no network listener and
  has no authentication of its own: it runs on your machine with the database credentials, so keep it
  local.

> **Use a local database with stdio.** The stdio server writes to whatever `DATABASE_URL` names.
> Pointing it at a shared or production database would let a model read and change that data after
> an in-app confirmation. There is no second owner check. To reach your deployed jobs, use the remote
> endpoint instead of exposing the database.

## Run it locally (stdio)

```sh
cd web
pnpm install
pnpm db:up              # Postgres on 127.0.0.1:5434, if it is not running
pnpm db:migrate
pnpm mcp                # speaks MCP on stdin/stdout; status goes to stderr
```

`pnpm mcp` loads `web/.env.local` when it exists (the same file `pnpm dev` uses) and needs
`DATABASE_URL`. It checks the database and the `jobs` table before the MCP handshake, and exits
with a message on stderr if either is missing.

### Client configuration

An MCP client launches the server as a child process. Use the wrapper with an absolute path; it
finds the repository itself, so it works whatever directory the client starts in:

```json
{
  "mcpServers": {
    "izipply": {
      "command": "/absolute/path/to/izipply/web/scripts/mcp",
      "env": { "DATABASE_URL": "postgres://jobfill:jobfill@127.0.0.1:5434/jobfill" }
    }
  }
}
```

`DATABASE_URL` can come from the client environment or from `web/.env.local`; the environment wins.
Use `scripts/mcp` rather than `pnpm mcp` in a client configuration: pnpm can write its own lines to
stdout, which belongs to the MCP protocol.

Run `pnpm dev` in `web/` alongside it if you want to see changes on the board. Writes bump the same
job revision the extension sync reads, so normal sync applies.

## Remote access (`/api/mcp`)

The web app serves the same server over
[Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports), so a
client connects to your published address and needs no checkout or database access.

### Connect a client

1. In izipply, open **Settings** → **Device tokens**, enter a name for this client, for example
   "MCP on laptop", set **Token type** to **MCP client**, and create it. Copy it while it is visible.
2. Point the client at `https://<your-domain>/api/mcp` and send the token as a bearer header. With
   Claude Code:

   ```sh
   claude mcp add --transport http izipply https://<your-domain>/api/mcp \
     --header "Authorization: Bearer <token>"
   ```

   Clients configured by file usually take the same two values:

   ```json
   {
     "mcpServers": {
       "izipply": {
         "type": "http",
         "url": "https://<your-domain>/api/mcp",
         "headers": { "Authorization": "Bearer <token>" }
       }
     }
   }
   ```

Use the `https://` address. Over plain HTTP the token and your jobs cross the network readable.

### Security model

Every device token has one scope, chosen when it is created, and opens one endpoint:

| Token type | Scope | `/api/mcp` | `/api/sync` |
| --- | --- | --- | --- |
| MCP client | `mcp` | yes, every write queued for your approval | `401` |
| Browser extension | `sync` | `401` | yes, writes without confirmation |

So an agent that reads its own client configuration and sends HTTP requests cannot skip your
approval through the sync API. Do not give an MCP client, or anything else a model controls, an
extension token: that one reads every synced job and writes or deletes jobs **without any
confirmation**. Use a separate token per client, so you can revoke one alone. Tokens created before
scopes existed are extension tokens; create a new **MCP client** token for MCP.

- **Transport.** HTTPS through your Cloudflare Tunnel (or the proxy described in
  [DEPLOY.md](DEPLOY.md)). The proxy that ends TLS can read the traffic.
- **Authentication.** Every request needs `Authorization: Bearer <token>` with an `mcp` token. A
  signed-in browser session is not accepted, and a request from another web origin is refused. Revoking the token in
  Settings refuses its next request. Suggestions it already queued stay on Home, under its name, until you
  accept or dismiss them.
- **Bounded tools.** The five tools below and nothing else, with the same column limits.
- **No write reaches your jobs from here.** The client is not trusted to ask you or to report your
  answer: `add_job`, `edit_job` and `delete_job` only queue a suggestion, and only the signed-in web app
  can accept one.
- **No silent overwrites or hard deletes.** Edits and deletes require the current revision, and
  delete is a soft delete that syncs to the extension.
- **Limits.** 20 failed sign-ins per address in 10 minutes, then `429` (a valid token is not locked
  out); 300 requests per token per minute; 1 MiB per message. The address comes from the header
  named by `CLIENT_IP_HEADER`, as for the waitlist.
- **Errors** carry a status and a generic sentence, never exception or database text.

### Sessions

The endpoint is stateful. A session belongs to the token that opened it. It is held in the web
process's memory, at most 20 at a time, and the least recently used one is dropped to make room. After
a restart or an update the client gets `404` and has to reconnect. Queued suggestions are stored in the
database, so they survive both. The endpoint needs a single web process, which is what
`docker-compose.prod.yml` runs.

## Tools

| Tool | Access | What it does |
| --- | --- | --- |
| `search_jobs` | read | Find live jobs by company, role or location, optionally by status. At most 50 compact rows, newest first, with `hasMore`. Notes are not included. |
| `get_job` | read | One live job with its notes, up to 100 status events, its current `revision`, duplicate candidates and validation issues. |
| `add_job` | write | Adds a job once approved. Company or role is required; a duplicate link or company-and-role is refused. |
| `edit_job` | write | Changes only the details supplied (company, role, location, link, notes, date sent) once approved. Requires the current `revision`; the status is not edited here. |
| `delete_job` | write | Soft-deletes once approved. Requires the current `revision`; the row, history and matched emails stay in the database, and the deletion syncs to the extension. |

Each write tool also takes an optional `reason` of up to 200 characters. It is shown with a queued
suggestion; the stdio prompt does not include it.

Reads never touch Gmail, posting text, recruiter contacts, credentials, the profile or the resume.
There is no raw SQL tool and no way to widen the columns or tables a tool returns.

Duplicate candidates are read with a fixed limit and only the id, company, role and link key; the
tool never loads notes, mail or other columns to find them.

A failed tool returns a generic message, and its stderr line carries only the error class and, when
Postgres supplied one, its SQLSTATE code. Drizzle's message (which contains the SQL and its
parameters) and pg's connection detail are never logged.

`add_job` refuses a date sent with `saved` or `filled`, and records today when a sent status
arrives without a date. `edit_job` changes details and the date sent, never the status.

### Validation

`get_job` returns `issues` (severity `warning` or `notice`) and `duplicateCandidates`:

- missing company, role or posting link;
- a sent status without a date sent, or a date sent on a job that was not sent;
- a date sent or status event in the future;
- a date sent that disagrees with the first applied status by more than a day;
- no status history, or a latest status that disagrees with the job's status;
- another live job with the same link or the same company and role.

Warnings do not block a write by themselves. They are what the owner should look at before
confirming.

## Approval queue (remote)

Over `/api/mcp`, a write tool checks its input and returns
`{ "queued": true, "proposalId": "…", "status": "pending" }`. Nothing has changed yet. The suggestion
appears under **Agent suggestions** on Home with the token's name, the reason, and every old and new
value. **Accept** applies it through the same functions the app uses; **Dismiss** discards it. From
four suggestions on, **Accept all** lists every change, deletions included, and applies them together
once you confirm. When all of them are new applications, **Add all** adds them at once, with Undo. There is no tool to accept, dismiss or list suggestions, so an agent
finds out by reading the job.

- A duplicate addition, a stale `revision`, a missing job or a change that changes nothing is refused
  at once and not queued.
- An edit or delete is checked against its `revision` again when you accept it, under the row lock. If
  the job changed in between, it is marked out of date and cannot be accepted, so your newer edit
  stays. An addition that has since appeared on the board is refused.
- A waiting suggestion is never rewritten. The same request again returns it; a different one for the
  same job and kind replaces it under a new id, so an Accept on the old card applies nothing. A second
  edit drawn from the same revision keeps the fields of the first.
- A new application and the employer's receipt for it are one row, and accepting it files the receipt under the job.
  If you added that mail yourself first, accepting fills in the link and whatever else the job is missing.
- **Let a client add by itself.** Settings → Device tokens has **Applications it sent** for each MCP client: ask every
  time (the default), add when the employer's receipt arrives, or add right away. Only an `add_job` with the status
  `applied` and a date up to today counts, at most 50 a day per token, and never one you dismissed, undid or deleted before. The tool then
  returns `{ "queued": false, "status": "accepted", "jobId": "…" }`, and Home lists the job under **Added for you** with Undo.
- At most 200 suggestions wait at a time. Beyond that, a new one is refused with `queue_full`.
- Suggestions stay in the web app: they are not synced to the extension and not part of an export.

## Confirmation in the client (stdio)

Over stdio, every write calls MCP **elicitation**, so the client shows the exact change to the owner
and asks for an explicit yes:

- The client must advertise form elicitation support. If it does not (including a client that only
  supports URL elicitation), the write is refused with `unsupported` and nothing changes.
- The prompt shows every proposed value whole: notes are never clipped, and an edit shows the full
  old and new text. Job text is JSON-quoted, so a line break or a sentence inside a company name or
  note cannot pose as another line of the prompt.
- When `add_job` gets a sent status without a date, the prompt shows the date that will be stored:
  today, the same calendar day the app records for a new application.
- Declining, cancelling, closing the prompt, timing out, or accepting the form without ticking
  **Confirm** all leave the database untouched.
- A cancelled or timed-out request stops before the write, even if the answer arrives as the
  request is aborted.
- The agent cannot confirm its own write. No tool takes a `confirmed` argument; an extra
  `confirmed: true` in the arguments is ignored.
- `edit_job` and `delete_job` also require the `revision` from `get_job`. The revision is checked
  under the same row lock as the write. If the owner changed the job in the meantime, the tool
  returns `stale` with the current revision and changes nothing. Read the job again and retry.

The add path asks the same app checks before the prompt: a duplicate would be a no-op, so it is
refused without asking.

## Limits

- **No status changes.** `edit_job` changes details and the date sent only. Move a job between
  applied, interviewing, offer, rejected and so on with the status picker in izipply.
- **No Gmail.** The server never reads Gmail or runs reply matching. New mail is the worker's job;
  after adding or editing a job here, open and save it once in izipply if you want cached replies
  matched to it.
- **No bulk writes by tools.** One job per call; there are no posting-text, contact, schedule, import,
  analytics or settings tools.

## Testing

```sh
cd web
pnpm vitest run tests/mcp.test.ts tests/mcp-http.test.ts
```

The suite runs the real MCP client and server over an in-memory transport against an isolated
PGlite database (migrations applied), covering the tool surface, bounded search, validation,
Gmail exclusion, confirmation refusal, confirmation timeout and mid-prompt abort, URL-only clients,
the exact prompt text, duplicate refusal, stale revisions, add/edit/delete and readback. It also
checks that a logged failure carries no SQL, parameters or credentials. One smoke test starts the
server as a real child process over stdio and performs a full add/edit/delete with confirmation.

`tests/mcp-http.test.ts` runs the SDK's Streamable HTTP client against the `/api/mcp` route handlers:
authentication, token scope and revocation, rate limits, session ownership and cleanup, reads, and the
approval queue: queued writes, accepting, dismissing, stale and duplicate refusal, the cap and rollback.

## Notes for maintainers

- `mcp/main.ts` is the stdio entry point; `mcp/http.ts` handles Streamable HTTP for
  `app/api/mcp/route.ts`; `mcp/server.ts` registers the tools, owns the confirmation prompts and
  picks `elicit` or `queue` mode; `lib/mcp/proposals.ts` holds the approval queue;
  `lib/mcp/jobs.ts` holds the bounded reads and revision-checked writes;
  `lib/mcp/validation.ts` holds the checks; `lib/mcp/errors.ts` turns a failure into a log label
  with no query text or parameters.
- The MCP SDK is a dependency of the web app, which bundles it for `/api/mcp`. The worker image
  does not include it: keep it out of `web/worker` and `worker-runtime`.
