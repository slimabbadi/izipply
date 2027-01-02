# Self-host izipply

Run the web app, Gmail worker and PostgreSQL on one VPS or Raspberry Pi. Cloudflare Tunnel gives
the web app a public HTTPS address without forwarding router ports. Sign-in is limited to your
Google account. PostgreSQL and the worker have no published ports. The worker connects outbound
to Pub/Sub and Gmail.

## 1. Prepare the host

- **VPS:** Use an amd64 Linux VM. On Debian, follow the Docker Engine installation steps and
  install the Compose and Buildx plugins from the same apt repository. [Docker for Debian](https://docs.docker.com/engine/install/debian/)
- **Raspberry Pi 4 or 5:** Install 64-bit Raspberry Pi OS and verify `uname -m` prints
  `aarch64`. Follow Docker’s Debian apt instructions using arm64 packages. [Docker for Raspberry Pi OS](https://docs.docker.com/engine/install/raspberry-pi-os/)

Start Docker and check that all three commands run:

```sh
sudo systemctl enable --now docker
docker version
docker compose version
docker buildx version
```

Prefix Docker commands with `sudo` if your host requires it. Use the same Docker access for the
backup cron job below. Install Git if needed, then clone and use a revision containing the
production Compose file:

```sh
git clone https://github.com/slimabbadi/izipply.git
cd izipply
install -m 600 web/.env.example .env
```

## 2. Add the public address and Google credentials

1. Add your domain to Cloudflare. Create a remotely managed tunnel and add a published
   application hostname such as `jobs.example.com`. Set its service URL to `http://web:3400`,
   using the Compose service name. Copy the connector token into `TUNNEL_TOKEN` in the root
   `.env`. Leave `COMPOSE_PROFILES=tunnel` to start the connector with izipply.
   [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/)
2. Set `BETTER_AUTH_URL=https://jobs.example.com` and `OWNER_EMAIL` to the Google account you
   will use. Set `SITE_URL` to the same public URL if you want the public pages to publish
   canonical, hreflang and sitemap URLs; without it those absolute URLs are left out.
   Generate separate values for `POSTGRES_PASSWORD` with `openssl rand -hex 32` and
   `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. The app uses secure session and
   Gmail-connect cookies in production. Keep the same auth secret across updates and restores.
3. In Google Cloud Console, use a **Web application** OAuth client and add both exact authorized
   redirect URIs for your hostname:
   - `https://jobs.example.com/api/auth/callback/google` for sign-in.
   - `https://jobs.example.com/api/gmail/callback` for connecting Gmail.
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Enable the Gmail and Pub/Sub APIs and
   follow the [Gmail setup](README.md#google-cloud-setup) to create the topic, pull subscription
   and subscriber service account. Set `GMAIL_TOPIC` and `PUBSUB_SUBSCRIPTION` to the full names
   under your Google Cloud project. Gmail access is read-only.
5. Put the Pub/Sub subscriber key outside the repo and make it readable by the worker’s container
   group, GID 1000 on a standard Docker install. For example, from a private copy named
   `pubsub-key.json` in your home directory:

   ```sh
   sudo install -d -m 0700 /etc/jobfill
   sudo install -o root -g 1000 -m 0640 ~/pubsub-key.json /etc/jobfill/pubsub-key.json
   ```

   Set `PUBSUB_KEY_FILE=/etc/jobfill/pubsub-key.json`. Compose mounts that file read-only.
   If your Docker setup remaps container IDs, use the mapped worker group instead. Remove the
   temporary key copy from your home directory once the worker is up.

## 3. Start and connect

Run these commands from the repo root:

```sh
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps -a
docker compose -f docker-compose.prod.yml logs --tail=80 migrate web worker cloudflared
```

The migration service runs `node dist/migrate.mjs`, a bundled copy of drizzle-orm's migrator, so the images
carry no build tooling. It should exit with code 0. The database, web app and worker should become
healthy. A healthy worker can query PostgreSQL. Settings → Gmail shows whether Gmail is connected
and whether the Gmail watch is active. The tunnel health check indicates whether it has connected
to Cloudflare.

Open your public HTTPS address, sign in, and click **Connect Gmail** in Settings. In the web
app’s **Connect a browser** section, name the device and choose **Create code**. The page shows the
server address and a code that works once and expires after 10 minutes. In the extension, choose
**Agree and connect** on the welcome page, or open **Settings** → **Sync with your izipply
server**, enter the address and the code, and the page shows when the browser has connected. Repeat with
a new code on each browser. Revoke a device’s token from the web app when you stop using it.

Pairing needs `BETTER_AUTH_SECRET`, which keys the code hashes, and the client address header your proxy
sets (`CLIENT_IP_HEADER`, `cf-connecting-ip` by default) so a flood of wrong codes from one address stops
early. The extension can still use a device token: create a **Browser extension** token under **Device
tokens**, copy it while it is visible, paste it with the address, click **Test connection**, then
**Turn on sync**. An extension from before pairing codes only has this way in.

Enabling sync merges your existing extension jobs with the server. Newer edits win by
`updatedAt`, and the server keeps its version on ties. The extension stays usable offline and
sends queued changes when it reconnects. Your profile, files and saved answers stay local.

### Other HTTPS options

For either option, clear `COMPOSE_PROFILES` in `.env`. Add a local Compose override named
`compose.loopback.yml` to give the host proxy access to the web app:

```yaml
services:
  web:
    ports:
      - "127.0.0.1:3400:3400"
```

Keep `compose.loopback.yml` in the repository root. Include `-f compose.loopback.yml` after the
production Compose file in commands that start or update izipply by hand; `deploy/pi-update.sh`
adds it automatically whenever the file exists, including on rollback, and checks the published
port answers after an update.

- **VPS with a public IP:** Point your domain at that IP and open ports 80 and 443 for Caddy.
  Configure Caddy with your domain and `reverse_proxy 127.0.0.1:3400`. Use the resulting HTTPS
  URL for the auth base URL, Google redirect URIs and extension. [Caddy reverse proxy](https://caddyserver.com/docs/quick-starts/reverse-proxy)
- **Private access:** Install Tailscale on the host and your devices. Use
  `tailscale serve --bg 3400` and use the resulting HTTPS hostname for auth, redirects and
  extension sync. Access requires a device on your tailnet. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

### Connect a private ProLife repository

Optional, and off until both settings below are in `.env`. The server then reads that one repository from GitHub, only
while you review a batch in Settings, and sends its contents nowhere else.

1. On GitHub, create a fine-grained personal access token limited to the ProLife repository, with **Issues: Read-only**
   and **Contents: Read-only** and an expiry date. Don't reuse a broader token.
2. Add the settings to `.env` and restart the web service:

   ```sh
   PROLIFE_REPOSITORY=owner/repository
   PROLIFE_GITHUB_TOKEN=github_pat_...
   # Only if someone other than the repository's owner publishes the issues, such as a bot:
   PROLIFE_AUTHORS=owner,publisher[bot]
   ```

To disconnect, remove the token and restart, then revoke it on GitHub. Jobs you added stay. The connection ignores these
settings in the demo and while `DEV_SKIP_SIGN_IN` is on. Links to ProLife are not in the JSON export, so a database
rebuilt from an export asks about each application again; a database backup keeps them.

### Show your Scout website

Optional, and off until `SCOUT_URL` is in `.env`. The Scout and Scout v2 pages show views that Scout serves on your own
computer. Scout v2 opens the live workflow canvas at `/workspace` on that same site. Your browser opens Scout
directly. The izipply server knows only its address and receives none of your applications, answers or résumés.

1. On your computer, offer Scout to your tailnet over https (`tailscale serve`) and let only your own Tailscale login in.
   Never use Tailscale Funnel or a public tunnel for it.
2. Allow izipply to show it: Scout names one origin that may frame it, here your `BETTER_AUTH_URL`.
3. Add the address to `.env` and restart the web service:

   ```sh
   SCOUT_URL=https://your-computer.your-tailnet.ts.net
   ```

The address is `https` without a path. Anything else leaves the page off. The page works while your computer is on and
the device you use is connected to Tailscale. When Scout doesn't answer within 10 seconds, the page says so. To
disconnect, remove the line and restart. `PROLIFE_DESK_URL` and `PROLIFE_DESK_TOKEN` from older versions do nothing now.

## Demo deployment (demo.izipply.com)

The public demo at https://demo.izipply.com runs the real web app against one schema per visitor in
a dedicated PostgreSQL database (Neon works well). It is a separate Vercel project, not the
self-hosted server above, and needs no worker, Google credentials, Gmail or model keys.

1. Import the repository into Vercel as a Next.js project and set **Root Directory** to `web`.
2. Add `JOBFILL_DEMO=1` and the demo database URL to the project’s environment variables:
   `DEMO_DATABASE_URL_UNPOOLED` (preferred), else `DEMO_DATABASE_URL`. Use the direct (unpooled)
   host, never one containing `-pooler`: demo mode sets a session `search_path`, which PgBouncer
   transaction pooling does not keep. Put the database in the region next to the deployment so
   every query stays short. Do **not** set `DATABASE_URL`, and keep `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL`, Gmail/Pub/Sub and model keys out of this project. Optional
   settings: `TIME_ZONE` (defaults to `Europe/Berlin`), `JOBFILL_DEMO_VISITORS` (cap on visitor
   schemas across the database, default 200) and `JOBFILL_DEMO_SECRET` (cookie signing key; the
   demo uses a fixed default when unset).
3. Deploy with the normal Next.js build. The project must run on the Node.js runtime. The build
   works with the DEMO_* variables unset or set to `[SENSITIVE]`; the URL is checked when the server
   starts and on first use. The demo database must be its own empty database: the first query refuses one
   that already has `public.jobs`, which would be a real izipply install.
4. Deploy with `deploy/vercel-release.sh demo` (see "Automatic deploys" below). It runs
   `node scripts/demo-smoke.mjs https://demo.izipply.com` on the live address and puts the previous
   deployment back if that fails. With several instances in front of the same database, pass each base URL
   to check writes survive across them.
5. Never set `JOBFILL_DEMO=1` on the self-hosted production server. Demo mode throws at startup when
   combined with `DATABASE_URL` or `SITE_LANDING_ONLY=1`, when it has no demo database URL, or when
   `JOBFILL_DEMO` is a value other than `1` or `0`.

In demo mode every page carries an inline script (`web/lib/demo/counter.ts`) that loads the visit
counter from `stats.slim-abbadi.com`, only when the browser's address is `demo.izipply.com`. It
drops pages and links it does not know, because a visitor may have typed them.

### How the hosting behaves

Demo mode runs on Vercel's serverless functions against a small managed PostgreSQL database. These
limits shaped the code, and anyone changing demo storage or connections needs to account for them:

- **Several servers at once.** Requests from one visitor can reach different servers. Anything in
  process memory may only be a cache that is safe to lose. The visitor id lives in a signed cookie
  and each visitor's data is a Postgres schema; the pool's in-memory `known` map only remembers
  which schemas were checked recently (`web/lib/demo/pool.ts`).
- **Servers pause between requests.** Timers stop, and open sockets stay open on the database
  side. Cleanup has to happen during a request or in Postgres itself. The pool's own idle timer
  cannot run while the instance is frozen, so `SESSION_SETUP` sets Postgres's
  `idle_session_timeout = '10s'` (and `idle_in_transaction_session_timeout = '30s'`) on every
  connection (`web/lib/demo/pool.ts`). Schema cleanup also runs during a request, when a visitor
  schema is created.
- **A connection can be dead after a pause.** Every checkout must expect a socket that died while
  the instance was frozen: discard it and open or verify a live connection instead of returning a
  stale client. `rawConnect` and `isConnectionError` in `web/lib/demo/pool.ts` do that, and a cached
  schema is verified with `SELECT current_schema()` before use.
- **The proxy runs separately.** `web/proxy.ts` and the start hook `web/instrumentation.ts` run in a
  function that does not contain the migration files. `web/proxy.ts` only signs and reads the
  visitor cookie and forwards the visitor id in a header, and `web/instrumentation.ts` checks only
  environment variables, never the database or migrations. The demo pool validates the database and
  loads the migrations on its first request.
- **The database is small.** It has 1 GB of memory and about 110 connections, shared by every
  server. The pool allows 3 connections per server (`DEMO_POOL_MAX` in `web/lib/demo/pool.ts`), and
  `CONNECT_BACKOFF_MS` waits and retries when the database refuses another session. Keep queries
  short, put the database in the same region as the deployment, and keep visitor schemas bounded by
  `JOBFILL_DEMO_VISITORS`.
- **Secrets are not in the build.** Vercel gives the build the text `[SENSITIVE]` in place of
  secret values, so the build must work without them. `DEMO_DATABASE_URL_UNPOOLED` and
  `DEMO_DATABASE_URL` are read and validated only at server start and on first use
  (`web/lib/demo/mode.ts`), never at build time; the build must also succeed when they are unset or
  `[SENSITIVE]`.

CI runs `scripts/demo-freeze-check.sh` against a throwaway Postgres on every pull request and release.

### Automatic deploys of the demo and izipply.com

Every `v*` tag deploys both, after the images are published, through the `vercel` job in
`.github/workflows/release.yml`. The job runs `deploy/vercel-release.sh --prepare <demo|site>` to
upload the build without switching the domain, saves the previous and candidate addresses to a
non-secret `$RUNNER_TEMP/vercel-release-<target>.state` file, and uploads that file as a
`vercel-release-state-<target>-<attempt>` Actions artifact (kept 30 days). It then runs `--promote`,
which switches the domain, checks the live address and switches back if the check fails. A failed
deploy never blocks the release. Rerun the failed job to try again.

If the runner is lost or hard-killed after the domain switches, the job's `if: always()` recovery step
cannot run. `.github/workflows/recover-vercel-release.yml` covers that runner-loss gap. A failed,
cancelled or timed-out `Release` run triggers a no-secret dispatcher that verifies the source is the
`release.yml` workflow on a `v*` tag, then dispatches recovery at that tag so the `vercel-demo` and
`vercel-site` environments still scope the token to `v*` tags. Recovery verifies the deploy job did not
succeed, downloads the saved state, and runs `deploy/vercel-release.sh --recover <target>`. It only
switches back while the domain still serves the recorded candidate; a successful release, newer
release or manual deployment is left unchanged. To recover by hand, dispatch it from the release tag:

```sh
gh workflow run recover-vercel-release.yml --ref v1.2.3 -f tag=v1.2.3 -f run_id=<release-run-id> -f target=demo
```

The workflow also fails closed on an untrusted or incomplete source run, missing or malformed state,
or an unreadable live address. If recovery cannot run (for example after the artifact expires), or
the script cannot confirm the switch back, restore the previous deployment in the Vercel dashboard.

The demo check runs the smoke test five times in a row on the live address and stops at the first
failure. A single run cannot catch a problem that builds up with use, like leaked database connections.
Five runs create 70 of the 200 visitor schemas, so an immediate rerun of the job still fits. The site
check is unaffected.

The GitHub environments `vercel-demo` and `vercel-site` each hold `VERCEL_TOKEN`, an environment secret
for one Vercel project, and are open to `v*` tags only. Both tokens expire on 2027-12-17 and nothing
reminds you, so keep the date in your calendar; an expired token fails the deploy job of the next
release. To rotate one, create a token in Vercel (Account Settings, Tokens) with that single project as
scope, replace the environment's `VERCEL_TOKEN`, and revoke the old token once a release has deployed
with the new one. An unused `github-release-izipply-demo` token may still be listed there; revoke it.

### What demo mode does

- Each visitor gets a signed cookie id and their own schema `demo_v_<sha256 of id>` in the demo
  database. The schema is migrated with the normal Drizzle migrations in `web/drizzle` (rewritten
  to that schema) and seeded with fictional example data whose dates are relative to the visit.
  The schema lives in Postgres, so a visitor’s changes are seen by every serverless instance.
  `demo_meta.visitors` keeps the schema version (a hash of the migration files and seed version),
  last use and hit count; a version change recreates that visitor’s schema, and a schema that went
  missing is recreated rather than answered with an error.
- Cleanup runs only when a visitor schema is created, off the visitor’s request path: one pass drops
  up to five registered schemas idle for more than two hours. The total is capped by
  `JOBFILL_DEMO_VISITORS` (default 200). Over the cap, single-hit visitors idle over six minutes are
  evicted first, then the oldest visitor idle over ten minutes; if nothing is evictable the request
  fails with a clear message.
- `robots.txt` in demo mode disallows every crawler, so crawlers do not create visitor schemas.
- The owner is a fixed demo account and `/sign-in` redirects into the app.
- Normal pages and writes work, including Export. Everything that reaches outside is off and its
  API route answers 404: Gmail connect, callback and polling, sync, pairing, notifications, MCP,
  the calendar feed, backup/spreadsheet import, connecting a browser, model sorting and monitoring.
  `/api/events` answers 204 so live refresh stops without opening a stream. Home and Settings say
  these integrations are not available in the demo where the owner would use them. A thin banner on
  every page says “Demo with example data. Changes reset.”, explains the German sample emails and links back to https://izipply.com.
- Run it locally against a throwaway or dedicated PostgreSQL database: from `web/` run
  `JOBFILL_DEMO=1 DEMO_DATABASE_URL_UNPOOLED=postgres://user:pass@host:5432/demo pnpm dev`, with
  `DATABASE_URL` unset in the environment and no `.env.local`. No worker or migration command runs
  alongside the demo.

## Release and update

Develop and test on your own computer. To release, tag a commit that passed CI and push the tag:

```sh
git tag v1.2.0
git push origin v1.2.0
```

The Release workflow runs the tests again and builds the web and worker images for amd64 and
arm64 on native runners. It pushes them to `ghcr.io/<owner>/jobfill-web` and `jobfill-worker`,
then creates the GitHub release. GitHub makes new packages private, so after the first release
open both packages on GitHub, go to **Package settings**, and set their visibility to public.
The images hold no secrets; the server gets those from `.env` at runtime.

The server follows releases with `deploy/pi-update.sh`. Once it's on a release, it never builds,
so updates take seconds even on a Raspberry Pi. Run it from cron every 10 minutes:

```sh
*/10 * * * * /opt/jobfill/app/deploy/pi-update.sh >> /opt/jobfill/update.log 2>&1
```

Set `JOBFILL_APP_DIR` and `JOBFILL_BACKUP_DIR` in the cron line if you don't use the default
`/opt/jobfill` layout. When a new release appears, the script:

1. Checks that both release images (`jobfill-web:<tag>` and `jobfill-worker:<tag>`) exist on
   GHCR, after taking the backup lock. If either is missing, it names the image and exits 1
   without dumping the database or changing the checkout, `.env` or containers.
2. Dumps PostgreSQL to `before-<tag>.dump`. After an update that failed or was cut off, it never
   replaces an existing dump: the new one becomes `before-<tag>-<time>.dump`.
3. Checks out the tag, sets `JOBFILL_TAG` in `.env`, then pulls the images.
4. Restarts the stack and waits for it to be healthy.
5. Only once it is healthy, deletes older `before-*.dump` files in the backup folder. It keeps
   the newest 5 (by modification time) and always this update's own; set
   `JOBFILL_KEEP_BEFORE_DUMPS` (a positive integer) to change that. A failed update prunes
   nothing. Pruning only removes regular files named `before-*.dump` directly in that folder,
   never the nightly `jobfill-*.dump` files, R2 copies or the database.
   It also removes old `jobfill-web` and `jobfill-worker` release images, keeping the newest 3 of
   each plus the new and previous version. Going back further downloads the images again.

When another update already holds the update lock, the script logs why it stopped and exits 0.
When the server is already on the requested version, it says so only if a version was passed as
an argument; a no-argument cron run stays silent. If the stack doesn't become healthy, it
switches back to the previous version and exits with an error that names the dump to restore if a
migration ran. Cron doesn't try that release again: each run logs `<tag> failed before` and exits 1
until a newer release appears or you retry it with `deploy/pi-update.sh <tag>`. A failure before the
new version starts, such as a broken download, is retried by the next run. So is an update that was
cut off, for example by a power loss. The script keeps track of this in `.update-state` in the
backup folder and deletes that file after a healthy update. Run `deploy/pi-update.sh v1.1.0`
to move to a specific release, including going back to an older one. All of this is part of the
script itself, so a change to it first applies to the update after the one that installs it.

#### Update from inside izipply

The server can also update when you click **Update now** in izipply. Set that up once, from the app folder:

```sh
sudo bash deploy/install-pi-updater.sh
```

It adds a systemd service that waits for a request from the web app and then runs `deploy/pi-update.sh`. Only this
setup step needs root. Updates run as the user who owns the app folder, who must be able to use Docker without
`sudo`; the script stops and names the command to run when that is missing. The web container gets one shared folder
for requests and no access to Docker. Set `JOBFILL_APP_DIR`, `JOBFILL_BACKUP_DIR` and `JOBFILL_UPDATE_TRIGGER_DIR`
after `sudo` if you don't use the default layout.

If you ran it before this section existed, run it again: it replaces the service. It may first stop and print a `chown`
command, because the earlier version left files that belong to root. Read its log with
`journalctl -u izipply-update.service`.

#### After an update

When `compose.loopback.yml` exists, the updater passes it in every Compose command and verifies
`/api/health` on the published port from the host before it counts the update as healthy;
otherwise it rolls back. A server installed with an older updater still runs that old script for
its first update, which starts the stack without the override. After that update finishes, run
once from the app folder so the fixed script takes over for later updates:

```sh
docker compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait
```

Check the result and logs:

```sh
docker compose -f docker-compose.prod.yml ps -a
docker compose -f docker-compose.prod.yml logs --tail=80 migrate web worker cloudflared
```

Without `JOBFILL_TAG`, `docker compose -f docker-compose.prod.yml up -d --build` still builds
from the checkout, for testing an unreleased commit on the server. Compose applies migrations
before starting the updated app and worker. Use
`docker compose -f docker-compose.prod.yml logs -f web worker` to follow logs. For the tunnel,
check that its route still targets `http://web:3400` and that the connector is healthy.

After a healthy update, `deploy/pi-update.sh` runs `deploy/pi-smoke.sh` and logs its output; a
failing smoke check is logged but does not roll back the update. Run `deploy/pi-smoke.sh` by hand
for a read-only check of the server: it finds the running web and worker containers, calls
`/api/health` and the unauthenticated 401s of `/api/notifications` and `/api/sync` from inside the
web container on the port from its `PORT` environment, prints both image tags plus the live job
and applied migration counts from the db container, and exits non-zero if any check fails.

## Read-only database queries

For checking data on the server without changing it, `deploy/pi-readonly-role.sql` creates or
updates the passwordless `jobfill_ro` role. It connects only over the db container's local socket,
runs with `default_transaction_read_only = on` and a 15s statement timeout, can read tables in
`public` and `drizzle`, and cannot read the secret columns `gmail_account.refresh_token`,
`device_tokens.hash`, `pairing_codes.hash` or `calendar_feeds.hash`. Run the script once from the
app folder as the `jobfill` role:

```sh
docker compose -f docker-compose.prod.yml exec -T db \
  psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 < deploy/pi-readonly-role.sql
```

Then run one read-only SQL statement from your computer through the Pi:

```sh
ssh <pi> 'bash /opt/jobfill/app/deploy/pi-query.sh -' < query.sql
```

It also accepts a file on the Pi, such as an example from `deploy/queries/`. `deploy/pi-query.sh`
refuses multiple statements, writes and psql meta-commands before contacting the db container,
and wraps the statement in `BEGIN READ ONLY; ... ROLLBACK;`. Re-run `pi-readonly-role.sql` if a
secret-bearing table or one of its safe columns changes.

## Back up and restore

`deploy/backup.sh` runs nightly and protects against losing the host, including a Raspberry Pi
SD card failure. It dumps PostgreSQL, encrypts the dump on the Pi with [age](https://age-encryption.org)
using a public key, and uploads it to a Cloudflare R2 bucket with rclone. R2 only ever sees
ciphertext, and the private key never lives on the Pi. It keeps the newest 30 daily copies in R2,
plus the last copy of each of the past 12 months. It exits non-zero and prints `BACKUP FAILED` to
stderr if any step fails, including the upload. It also keeps 14 days of plain dumps in
`/opt/jobfill/backups` (mode 600) for fast restores while the Pi is healthy.

The dump holds only the database. To rebuild after losing the Pi you also need `.env` (including
`BETTER_AUTH_SECRET` and `POSTGRES_PASSWORD`), the Pub/Sub key file and the tunnel token. Keep
those in a password manager too.

### One-time setup

1. **Create the bucket.** In the Cloudflare dashboard open **R2 Object Storage** and create a
   bucket named `jobfill-backups`. The free tier of 10 GB is far more than 42 dumps need.
2. **Create a bucket-scoped token.** In R2 choose **Manage API tokens** → **Create API token**.
   Set the permission to **Object Read & Write** and limit it to the `jobfill-backups` bucket.
   Pruning needs delete rights, which this permission includes. Copy the **Access Key ID**, the
   **Secret Access Key** (shown once) and the endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
3. **Install the tools on the Pi.**

   ```sh
   sudo apt install age rclone
   rclone config providers | grep -i cloudflare   # if empty, install a newer rclone from rclone.org
   ```

4. **Write the rclone config** as the user that runs the cron job, readable only by that user:

   ```sh
   install -m 600 /dev/null /opt/jobfill/rclone.conf
   nano /opt/jobfill/rclone.conf
   ```

   ```ini
   [jobfill-r2]
   type = s3
   provider = Cloudflare
   access_key_id = <Access Key ID>
   secret_access_key = <Secret Access Key>
   endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   region = auto
   no_check_bucket = true
   no_head = true
   ```

   `no_check_bucket` stops rclone from trying to create the bucket, which a bucket-scoped token
   isn't allowed to do. `no_head` skips the check rclone runs after each upload: Debian's rclone
   1.60 asks for the object by version id, which R2 answers with `501 Not Implemented`. The
   backup script compares the uploaded size itself. R2 has no ACLs, so leave `acl` out. Check it works with
   `RCLONE_CONFIG=/opt/jobfill/rclone.conf rclone lsf jobfill-r2:jobfill-backups`. An empty bucket
   prints nothing and no error; a permission error points at the token.
5. **Generate the age key pair on your own computer, not on the Pi.** age 1.4 and newer make a
   post-quantum key by default, which Debian's age 1.2 can't encrypt to, so add `-pq=false` there:

   ```sh
   age-keygen -pq=false -o jobfill-backup.key    # age 1.4 or newer
   age-keygen -o jobfill-backup.key              # age 1.3 or older (no -pq flag)
   age-keygen -y jobfill-backup.key              # prints the public key, starting with age1
   ```

   Save the contents of `jobfill-backup.key` in your password manager and in one second place
   such as an offline backup, then remove the file from your computer if you like. **Without this
   key the backups can't be decrypted**, so don't skip the second copy and do the restore test
   below before relying on it. Never put it on the Pi or in the repo.
6. **Put the public key on the Pi.** It is not secret.

   ```sh
   echo 'age1...paste the public key...' > /opt/jobfill/backup-age-recipients.txt
   ```

7. **Run it once by hand** and check the output ends with `backup finished`:

   ```sh
   /opt/jobfill/app/deploy/backup.sh
   RCLONE_CONFIG=/opt/jobfill/rclone.conf rclone lsf jobfill-r2:jobfill-backups
   ```

   age 1.4 and newer print a notice about quantum computers on every classic-key run. It is
   harmless; the backup succeeded if the script exits 0.
8. **Add the cron job** with `crontab -e` as a user that can run Docker:

   ```sh
   0 2 * * * /opt/jobfill/app/deploy/backup.sh >> /opt/jobfill/backup.log 2>&1
   ```

   Nothing alerts you if cron itself stops running. For that, make a free check at
   healthchecks.io (or similar) and add its ping URL to the cron line as
   `JOBFILL_BACKUP_PING_URL=https://hc-ping.com/<id>` before the command. The script pings it only
   after a fully successful run, so a missed or failed night raises the alert. Keep that URL out of
   the repo.

The script's defaults match `deploy/pi-update.sh` (`/opt/jobfill/app`, `/opt/jobfill/backups`).
Override them with `JOBFILL_APP_DIR`, `JOBFILL_BACKUP_DIR`, `JOBFILL_AGE_RECIPIENTS`,
`JOBFILL_BACKUP_REMOTE`, `RCLONE_CONFIG`, `JOBFILL_KEEP_DAILY`, `JOBFILL_KEEP_MONTHLY` and
`JOBFILL_KEEP_LOCAL_DAYS`. The token lives on the Pi and can delete backups, so someone who gets
into the Pi could erase the bucket as well. Your copy of the key and the monthly restore test are
what you fall back on.

### Restore

Use the same `BETTER_AUTH_SECRET` and pause extension sync on each browser before replacing the
data. Take a dump of the current database first if it is reachable. On a new Pi, set up the host
and `.env` from sections 1 to 3 first, then recreate `/opt/jobfill/rclone.conf` from the token
(or create a new token). Work in RAM-backed `/dev/shm` so the key and plain dump never touch the
SD card:

```sh
cd /opt/jobfill/app
export RCLONE_CONFIG=/opt/jobfill/rclone.conf
rclone lsf jobfill-r2:jobfill-backups | tail -n 5     # pick a backup
work=$(mktemp -d /dev/shm/jobfill-restore.XXXXXX)
cat > "$work/key"                                      # paste jobfill-backup.key, then Ctrl-D
rclone copyto jobfill-r2:jobfill-backups/jobfill-YYYY-MM-DD.dump.age "$work/restore.dump.age"
age -d -i "$work/key" -o "$work/restore.dump" "$work/restore.dump.age"
docker compose -f docker-compose.prod.yml exec -T db pg_restore -l < "$work/restore.dump" | head -n 5
```

`age` checks the whole file before it writes it, so a truncated or tampered download fails here
instead of half-restoring. Then start the database, stop its writers and load the dump:

```sh
docker compose -f docker-compose.prod.yml up -d --wait db
docker compose -f docker-compose.prod.yml stop web worker
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U jobfill -d jobfill --clean --if-exists --single-transaction --exit-on-error \
  < "$work/restore.dump" &&
  docker compose -f docker-compose.prod.yml run --rm migrate &&
  docker compose -f docker-compose.prod.yml exec -T db \
    psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 -c "UPDATE app_settings SET sync_epoch = gen_random_uuid() WHERE id = 'app';" &&
  docker compose -f docker-compose.prod.yml up -d
rm -rf "$work"
```

If the Pi is fine and you only need a recent copy, skip R2 and the key: use a plain dump from
`/opt/jobfill/backups` (`jobfill-YYYY-MM-DD.dump`, or the `before-<tag>.dump` that
`deploy/pi-update.sh` writes and names in its error) in place of `"$work/restore.dump"`.

The migration adds sync metadata to older dumps. The SQL then rotates the sync epoch, which
a dump otherwise restores to its saved value. Resume sync in the same browser profiles.
Extensions that previously recorded the server's epoch will send their local jobs again and
read the restored job list from the beginning. Before a future restore, let each browser
complete a sync with the updated extension and server so it records the epoch.
Tokens created after the dump must be created again. If the auth secret changed, reconnect Gmail.

### Monthly restore test

Put a monthly reminder in your calendar. A backup you haven't restored is only a hope. Run the
download and decrypt steps above with the newest backup, then load it into a scratch database
instead of production and compare:

```sh
docker compose -f docker-compose.prod.yml exec -T db createdb -U jobfill restore_test
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U jobfill -d restore_test --no-owner --exit-on-error < "$work/restore.dump"
docker compose -f docker-compose.prod.yml exec -T db psql -U jobfill -d restore_test -Atc 'select count(*) from jobs'
docker compose -f docker-compose.prod.yml exec -T db psql -U jobfill -d jobfill -Atc 'select count(*) from jobs'
docker compose -f docker-compose.prod.yml exec -T db dropdb -U jobfill restore_test
rm -rf "$work"
```

The two counts should match, or differ only by jobs added since 02:00. Also check that the
newest file in `rclone lsf` is from last night.
