# Set up izipply for someone

You are the installer. Someone pointed you at <https://github.com/slimabbadi/izipply> and asked you to
set it up for them. They may know very little about computers. This guide tells you what to ask,
what to detect yourself, what to run, how to check it worked, and how to hand it over.

izipply has three parts: a browser extension that fills job application forms and keeps a local job
list, a private web app that can sync with the extension, and an optional MCP server. The extension
works on its own with no account, server or AI. Start there unless the person asks for more. Every
path below ends with something that works, so they can stop after any path.

This file is for installing izipply. If you are changing izipply's code, read [AGENTS.md](AGENTS.md)
instead.

## 1. How to behave

- Explain each step in plain words before you run it. Say what it is for and what it will change.
- Ask one small group of questions at a time, then wait. Do not ask everything at once.
- Offer options with a recommended default, and say the cost, effort and trade-offs.
- Never assume the person's OS, computer, browser, accounts or goals. Detect what can be detected
  instead of asking:
  - OS and CPU architecture: `uname -s` and `uname -m` on Linux/macOS; `[Environment]::OSVersion` and
    `$env:PROCESSOR_ARCHITECTURE` in PowerShell on Windows.
  - Installed tools and versions: `node -v`, `pnpm -v`, `git --version`, `docker --version`,
    `docker compose version`, `docker buildx version`. Check whether Docker is running with
    `docker info`.
  - Free ports: the Node one-liner in path 2.
  - Existing installs: look for an existing clone (a folder with `.git` and `package.json`), existing
    containers (`docker ps -a --format '{{.Names}}\t{{.Ports}}'`), and whether an extension is already
    loaded. Never stop, reuse, overwrite or delete an existing install or someone else's containers.
  - Browser: detect installed Chrome, Chromium, Edge, Brave or Firefox where you can, then ask which
    one they use. You cannot see what browser they are reading this in, so ask that.
- Get explicit approval before you: install system packages, use `sudo`, open network access (ports,
  firewall, tunnel, Tailscale), create any cloud resource, or spend any money. Say exactly what will
  be installed or changed and what it costs. If approval is refused, stop that part and report what
  is still working.
- Never pipe a downloaded script into a shell (`curl | sh`, `irm | iex`, and so on). Use official
  installers and package managers from the vendor's documentation.
- Tell the person what only they can do, and walk them through it one step at a time: browser clicks
  such as Developer mode and **Load unpacked**, account sign-ins (Google, Cloudflare, Tailscale, VPS
  provider), Google and Cloudflare console pages, and typing secrets into an `.env` file. Wait for
  them to say it is done, or look at the screen if you share one.
- Do not weaken security to make setup shorter. In particular, `DEV_SKIP_SIGN_IN` is for this
  computer only; see path 2 for exactly what guards it.
- Check every step's expected result before moving on. Use the "When it fails" list when it does not.

## 2. Secrets

- Never ask for a password, API key, client secret, token, recovery key or pairing code in chat.
- Never print, log, echo, screenshot, paste or commit a secret. Do not run `cat .env`, `set -x`, or
  a command that puts a secret in its arguments where it can be copied into logs. Do not commit
  `.env`, `web/.env.local`, `web/.secrets/` or recovery keys. They are ignored by git; keep them out
  of git anyway.
- Generate what can be generated straight into the file (these are not secrets shown to you):
  `POSTGRES_PASSWORD` with 32 random bytes as hex, and `BETTER_AUTH_SECRET` with 32 random bytes as
  base64. The commands below write them straight into the file and print only a confirmation.
- Have the person put the remaining secrets and account values into `.env` or `web/.env.local`
  themselves: Google client ID and secret, Cloudflare tunnel token, API keys, and so on. Tell them
  which line to edit and open the file for them; do not read the values back.
- Check that a value is present without showing it. The checks below print only `set` or
  `missing`.
- File modes: `.env` and `web/.env.local` must be mode `600` (readable only by their owner). The
  commands below create them with `mode: 0o600` and run `chmodSync`. `.env` at the repository root
  is for the production Compose stack; `web/.env.local` is for running the web app on this computer.
- One-time codes and device tokens shown in the web app are secrets too. Have the person enter them
  directly in the extension or their MCP client, or write them to a mode-600 local file without
  echoing them. Never paste them into chat.

Generate secrets straight into a file (works on Linux, macOS and Windows with Node):

```sh
node - <<'EOF'
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = process.env.ENV_FILE || '.env';
let text = fs.readFileSync(path, 'utf8');
const set = (key, value) => {
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, 'm').test(text)
    ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line)
    : `${text.trimEnd()}\n${line}\n`;
};
const generate = (key, value) => {
  if (new RegExp(`^${key}=\\S`, 'm').test(text)) return console.log(`${key}: already set, kept`);
  set(key, value);
  console.log(`${key}: generated in ${path}`);
};
generate('POSTGRES_PASSWORD', crypto.randomBytes(32).toString('hex'));
generate('BETTER_AUTH_SECRET', crypto.randomBytes(32).toString('base64'));
fs.writeFileSync(path, text, { mode: 0o600 });
fs.chmodSync(path, 0o600);
EOF
```

It keeps a value that is already there. Never replace either one on a running install: the database
keeps its first password, and a new auth secret means reconnecting Gmail.

For the server's root `.env`, this snippet sets both generated values. Path 2 has its own version
for `web/.env.local`, which also sets the local database URL and port.

Check values without printing them (edit the list of keys for the path you are on):

```sh
node - <<'EOF'
const fs = require('node:fs');
const path = process.env.ENV_FILE || '.env';
const keys = ['POSTGRES_PASSWORD', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'OWNER_EMAIL',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GMAIL_TOPIC', 'PUBSUB_SUBSCRIPTION', 'PUBSUB_KEY_FILE',
  'JOBFILL_TAG', 'TUNNEL_TOKEN']; // TUNNEL_TOKEN only matters with Cloudflare Tunnel
const mode = fs.existsSync(path) ? fs.statSync(path).mode & 0o777 : 0;
const text = fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : '';
console.log(`${path}: ${fs.existsSync(path) ? `mode ${mode.toString(8)}` : 'missing'}`);
for (const key of keys) {
  const match = text.match(new RegExp(`^${key}=(.*)$`, 'm'));
  const value = (match?.[1] ?? '').trim();
  const placeholder = !value || value.includes('YOUR_PROJECT') || value.includes('<') || value.includes('example.com');
  console.log(`${key}: ${placeholder ? 'missing or placeholder' : 'set'}`);
}
EOF
```

## 3. Ask the person

Ask these in small groups, in this order. Skip a question when you have already detected the answer
or a previous answer settles it.

1. **What do you want installed?**
   - **Browser extension only (recommended start):** fills forms and keeps your job list in your
     browser. No account, no server, no cost. This becomes path 1.
   - **Also try the web app on this computer:** adds Today, a Jobs board, job pages and Analytics
     using a local database. Still no cloud account; needs Docker on this computer. After path 1
     this becomes path 2.
   - **Sync my jobs through my own server:** adds the private web app reachable from your other
     devices. Needs a VPS or a 64-bit Raspberry Pi, a Google account for sign-in and Gmail, and
     either a domain or a Tailscale network. This becomes path 3 after path 1.
   They can choose more than one; do them in order and let them stop after any step.
2. **Which browser will you use?** Chrome, Edge or Brave use the `dist/chrome-mv3` build. Firefox uses
   `dist/firefox-mv2/manifest.json` as a temporary add-on that unloads when Firefox closes. Safari is
   not supported; there is no Safari build. If they use more than one, repeat the load step for each.
3. **If they chose the local web app:** is Docker installed and running, and may you use it? If
   Docker is missing, either ask approval to install Docker Desktop/Docker Engine, or stop after the
   extension and explain that the local web app waits until Docker is available. Do not install
   Docker without approval.
4. **If they chose a server:** VPS or Raspberry Pi?
   - VPS: amd64 Linux (Debian or Ubuntu). Ask which provider and whether they have SSH access.
   - Raspberry Pi: Pi 4 or Pi 5 with 64-bit Raspberry Pi OS; `uname -m` must print `aarch64`.
     32-bit Raspberry Pi OS (`armv7l`) is unsupported because the release images are amd64 and arm64
     only. macOS and Windows are not supported as the server for this Compose stack.
5. **If they chose a server, how will the browser reach it?**
   - **Cloudflare Tunnel (recommended default):** needs a domain whose DNS you manage at Cloudflare
     and a free Cloudflare account; no router ports to open; free. This becomes path 3A.
   - **Caddy:** needs a domain pointing at the server's public IP and inbound ports 80 and 443; free
     software, no Cloudflare account; the server is public. This becomes path 3B.
   - **Tailscale:** private access from devices signed in to the same tailnet; no public domain or
     ports, free personal plan; the browser devices also need Tailscale. This becomes path 3C.
6. **If they chose a server, which Google account should be the owner?** It must be a Gmail address
   they can sign in to, because the web app allows only that one account. Ask only the address, never
   a password. A Google Cloud project on that account is required for sign-in and Gmail; walk them
   through it in path 3. Ask whether they want Gmail replies sorted; if yes, they need the worker and
   a Pub/Sub subscription (part of path 3). If no, still explain that the current production Compose
   file requires Gmail/Pub/Sub settings to start; path 3 explains the working route.
7. **Optional add-ons, one at a time after a working path:**
   - **Gmail replies (local web app only):** needs Google OAuth and Pub/Sub setup, a service account
     key, and `pnpm worker` running next to the dev server. Optional; the app works without it.
   - **A model for sorting replies:** word matching is the default, free and sends nothing. Jev or
     another model needs an API key from that provider; usage may cost money. Optional.
   - **MCP client:** lets an AI assistant search and read jobs, and propose additions/edits/deletes
     for you to approve. Needs the web app; remote MCP needs the HTTPS server, local stdio needs the
     local database. Optional.
   - **Backups:** the extension has built-in export and weekly backups. The server's encrypted
     nightly backup needs a Cloudflare R2 bucket, an age key kept off the server, and rclone.
     Optional but recommended once there is real data.
   - **Monitoring:** uptime checks, heartbeats and optional Sentry error reports. Optional.
8. **Time zone:** izipply defaults to `Europe/Berlin`. You can detect the computer's time zone with
   `node -e "console.log(Intl.DateTimeFormat().resolvedOptions().timeZone)"` and offer that value.
   Set `TIME_ZONE` to the IANA name if they confirm it; otherwise leave the default.

## 4. Choose a path

Every row leaves a working install. Stop whenever the person wants; add-ons later are fine.

| Path | What you get | What is needed | Rough cost | Difficulty |
| --- | --- | --- | --- | --- |
| **1. Extension only (recommended start)** | Fills application forms, local Jobs board, Profile, Saved answers, Tools, Settings and backups. Works offline, no account, no server. | Git, Node, pnpm, a supported browser. | Free. | Easy. |
| **2. Local web app on this computer** | Today, Jobs board, job pages, Add job, Analytics, Settings, local extension sync. No Gmail unless you add it. | Path 1 tools plus Docker and a Postgres container; free local ports. | Free. | Medium. |
| **3A. Server + Cloudflare Tunnel** | Private web app at an HTTPS address, Gmail replies, extension sync, MCP endpoint. | VPS or 64-bit Pi, domain on Cloudflare, Google Cloud project (OAuth + Gmail API + Pub/Sub). | VPS about US$4–10/month (or a Pi you already own); domain about US$10–20/year; Cloudflare Tunnel free; Google Cloud free tier for one mailbox (check current terms). | Medium to hard. |
| **3B. Server + Caddy** | Same as 3A, public HTTPS with ports 80/443 instead of Cloudflare Tunnel. | Same server and Google setup, a domain pointed at the server's IP, ports 80/443 open, Caddy installed. | VPS + domain; no Cloudflare Tunnel. | Medium to hard. |
| **3C. Server + Tailscale** | Same web app, but private to devices on your tailnet; no public domain needed. | Same server and Google setup, Tailscale on server and devices, Google Cloud project. | VPS (or existing Pi); Tailscale personal plan free; no domain. | Medium to hard. |

The server's release images are public on GHCR (`ghcr.io/slimabbadi/jobfill-web` and
`ghcr.io/slimabbadi/jobfill-worker`, amd64 and arm64). Each release also has a
prebuilt Chrome, Edge and Brave extension, `izipply-chrome.zip`: for path 1 the person can unzip it and
load that folder without Node or pnpm. Firefox needs a build from source, and the steps below build
from source for every browser.

Optional add-ons after any path:

| Add-on | What you get | What is needed | Rough cost / effort |
| --- | --- | --- | --- |
| **Gmail replies** | Replies suggested on Today as they arrive; status changes only when you confirm. | Local: Google Cloud setup, Pub/Sub service account key, `pnpm worker`. Server: already part of path 3. | Free at personal volume; Google Cloud billing/free-tier terms apply; setup is the hardest part. |
| **Model sorting** | Jev or another chat model sorts replies; word matching can check it. | API key from TypeSafe, OpenCode Go or another OpenAI-compatible provider; set in server env, choose in Settings. | Provider pricing varies; may cost per request. Word matching stays free. |
| **MCP client** | AI assistant can search/read jobs; writes wait for your approval. | Remote: path 3 HTTPS address + MCP client token. Local stdio: path 2 database + client config. | Free; client setup minutes. |
| **Backups** | Encrypted nightly database copies off the server, plus extension exports. | Extension: built in. Server: Cloudflare R2 bucket/token, age key pair, rclone, cron. | R2 free tier is plenty for one database; setup ~20 minutes. |
| **Monitoring** | Alert when the site, worker or backup stops; optional error reports. | Uptime check on `/api/health`, healthchecks.io pings, optional Sentry DSN. | Free tiers; minutes to set up. |

## 5. Paths step by step

### Common prerequisites (path 1 and everything after it)

First check what is already there:

```sh
node -v
pnpm -v
git --version
```

- Use **Node 26** (what CI and the Docker images use). Node 24 also satisfies the project's declared
  dependency ranges; versions older than 22.12 or the odd releases 23/25 are not supported by
  Vitest's range. Recommend Node 26.
- Use **pnpm 11.11.0** (pinned by CI and the Dockerfile). Node 26 does not include Corepack; install
  pnpm with npm after approval: `npm install -g pnpm@11.11.0`.
- Git is needed to clone the repository.

If a tool is missing or too old, explain what you need to install, get approval, and use the
official installer from the vendor:

- Node: <https://nodejs.org/en/download> (official installer, or the official package instructions).
- Git: the OS package manager or <https://git-scm.com/downloads>.
- Docker (paths 2 and 3 only): Docker Desktop for macOS/Windows, Docker Engine with the Compose and
  Buildx plugins for Linux from <https://docs.docker.com/engine/install/>. On Linux, Debian and
  Raspberry Pi OS instructions are linked in [web/DEPLOY.md](web/DEPLOY.md#1-prepare-the-host).
- Do not install Node, pnpm or git with `curl | sh`.
- After installing, open a new terminal if needed so `PATH` updates, then run the check commands
  again. Do not continue until versions match.

Choose a parent folder the person can keep, then clone:

```sh
git clone https://github.com/slimabbadi/izipply.git
cd izipply
```

Expected: `git status` shows a clean checkout on `master`. Keep the folder where it is: the unpacked
extension points at it, so moving it later means reloading the extension.

Windows note: this guide's shell blocks are POSIX (Linux/macOS). Windows can run the same Node,
pnpm, git and Docker commands in PowerShell or Windows Terminal; replace POSIX-only commands such
as `install -m 600` with the Node alternatives shown. Linux is the only platform verified for
this guide; macOS and Windows are expected to work for the extension and local web app but are
unverified, and are not supported as server hosts. Always mark what you did not verify.

### Path 1: Browser extension only

What the person gets: the extension fills forms from profile details saved once, tracks jobs
locally in the browser, shows Resume fit, and saves backups. It uses no account, server or AI.

From the repository root:

```sh
pnpm install
```

Expected: exits 0 and prints `Done`; it also runs `wxt prepare`. If install fails because of a
lockfile or registry problem, check the network and Node/pnpm versions; do not delete the lockfile.

Then build for the browser they chose:

- Chrome, Edge or Brave:

  ```sh
  pnpm build
  ```

  Expected: exits 0, ends with `Finished`, and creates `dist/chrome-mv3/manifest.json`.

- Firefox:

  ```sh
  pnpm build:firefox
  ```

  Expected: exits 0 and creates `dist/firefox-mv2/manifest.json`.

Verify the files exist before asking the person to click:

```sh
node -e "for (const p of ['dist/chrome-mv3/manifest.json','dist/firefox-mv2/manifest.json']) console.log(p, require('fs').existsSync(p))"
```

Load it — this part needs the person's browser:

- **Chrome:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and
  choose the `dist/chrome-mv3` folder inside the repository.
- **Edge:** open `edge://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose
  `dist/chrome-mv3`.
- **Brave:** open `brave://extensions`, turn on **Developer mode**, click **Load unpacked**, and
  choose `dist/chrome-mv3`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and
  choose `dist/firefox-mv2/manifest.json`. Firefox unloads it when Firefox closes; there is no
  signed permanent Firefox build here. Firefox runtime use was not verified while writing this
  guide; say so if they choose Firefox.

Expected and verification:

1. On first install the extension opens the dashboard welcome page "Welcome to izipply". It lists what izipply
   reads and saves. Until the person agrees there, izipply does nothing on any page.
2. The person reads it and clicks **Agree and use locally** themselves; don't agree for them. For an extension-only install this is the right choice; no
   account is created and nothing leaves the browser.
3. The Profile page opens (or open the dashboard from the extension's corner menu → **Open dashboard**). Fill a few details
   such as first name, last name and email, and click **Save** / wait for **Saved**. Add a resume if
   they want Resume fit.
4. Pin the extension if the toolbar icon is hidden behind the puzzle-piece menu.
5. On a real application form, the side panel (or popup) should say **Ready to fill this form** and
   its **Fill N fields** button should work. It never submits for them. Reload tabs that were open
   before installing. In Chrome the toolbar icon opens the side panel by default; the corner menu or
   Settings → Filling forms can use the popup instead.

When it fails:

- `pnpm: command not found` → install pnpm 11.11.0 with approval, reopen terminal.
- `node -v` too old or build errors mentioning Node → install Node 26 and rerun `pnpm install`.
- **Load unpacked** fails or says manifest missing → they picked `dist` instead of `dist/chrome-mv3`
  (or did not build for that browser). Re-run the build and pick the folder that directly contains
  `manifest.json`.
- **Developer mode** switch is off or hidden → turn it on; the Load unpacked button appears.
- Extension changed after a rebuild → click the reload icon on izipply's card on the extensions page,
  then reload the application form tab.
- Toolbar icon missing → use the extensions/puzzle-piece menu to pin izipply.
- Extension says "Can’t read this page" or the fill button reports no form → reload the tab; the
  page may be a browser page or a form in an embedded frame. Try a normal application page.

### Path 2: Web app locally on this computer

What the person gets: Today, Jobs, Add job, Analytics, job pages, Settings and Trash in a web app at
a local address, stored in Postgres on this computer. Gmail is not connected and no worker runs.
The web app runs on `127.0.0.1` only. Sign-in is skipped on this computer only by
`DEV_SKIP_SIGN_IN=1`. In [web/lib/auth.ts](web/lib/auth.ts), `viewer()` returns `'owner'` before
checking a session only when `process.env.NODE_ENV === 'development'` and
`process.env.DEV_SKIP_SIGN_IN === '1'`; any other value or build ignores it. `pnpm dev` runs
`next dev`, which sets `NODE_ENV=development`. A production build (`next build`/`next start`, which
sets `NODE_ENV=production`) and the Docker image ignore the variable; never put
`DEV_SKIP_SIGN_IN` in a reachable server or its `.env`.

Prerequisites: path 1 tools already checked, plus Docker running:

```sh
docker --version
docker compose version
docker info
```

`docker info` must exit 0. On Linux, permission denied means this user cannot talk to the Docker
socket; ask approval to either run Docker commands with `sudo` or add the user to the `docker`
group (`sudo usermod -aG docker "$USER"`, then log out and back in). Do not change groups without
approval.

Check for port clashes and existing installs before starting anything:

```sh
docker ps -a --format '{{.Names}}\t{{.Ports}}'
node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(5434,'127.0.0.1',()=>{s.close();console.log('5434 free')})"
node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(3400,'127.0.0.1',()=>{s.close();console.log('3400 free')})"
```

If 5434 is free and no existing `jobfill` / izipply database container exists, you can use `pnpm
db:up` (project `jobfill`, container `jobfill-db-1`, port 5434). If either is in use by someone
else's or an existing install, do not stop or reuse it; choose two free ports and use the `docker
run` container in the next step with a unique name instead. You can ask Node for a free port:

```sh
node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"
```

Run it once for the database port and once for the web port. In the commands below, replace
`<db-port>` and `<web-port>` with the chosen numbers (use `3400` and `5434` if they were free).

Create `web/.env.local` with mode 600 and generate its secret straight into the file:

```sh
node - <<'EOF'
const fs = require('node:fs');
const crypto = require('node:crypto');
// COPYFILE_EXCL stops here rather than overwrite settings from an earlier install.
fs.copyFileSync('web/.env.example', 'web/.env.local', fs.constants.COPYFILE_EXCL);
let text = fs.readFileSync('web/.env.local', 'utf8');
const set = (key, value) => {
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, 'm').test(text)
    ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line)
    : `${text.trimEnd()}\n${line}\n`;
};
set('DATABASE_URL', 'postgres://jobfill:jobfill@127.0.0.1:<db-port>/jobfill');
set('BETTER_AUTH_URL', 'http://127.0.0.1:<web-port>');
set('BETTER_AUTH_SECRET', crypto.randomBytes(32).toString('base64'));
set('DEV_SKIP_SIGN_IN', '1');
fs.writeFileSync('web/.env.local', text, { mode: 0o600 });
fs.chmodSync('web/.env.local', 0o600);
console.log('wrote web/.env.local (mode 600)');
EOF
```

If it stops with `EEXIST`, there is already a `web/.env.local`: ask the person whether to keep that
install before changing anything. Edit the placeholders `<db-port>` and `<web-port>` in `web/.env.local` to the real numbers (use a
text editor or `sed`; do not print the file). Leave the Google and Gmail lines blank for now; they
are not needed for the local app. `DEV_SKIP_SIGN_IN=1` is only for this local development server.

Start the database:

- Default, when 5434 was free and no existing `jobfill` container exists:

  ```sh
  cd web
  pnpm db:up
  ```

  Expected: exits 0 after waiting for health; `docker ps` shows a container on `127.0.0.1:5434`.

- Separate container, when 5434 or project `jobfill` is already used:

  From the repository root:

  ```sh
  docker run -d --name izipply-local-db \
    -p 127.0.0.1:<db-port>:5432 \
    -e POSTGRES_USER=jobfill -e POSTGRES_PASSWORD=jobfill -e POSTGRES_DB=jobfill \
    -v izipply-local-db-data:/var/lib/postgresql/data \
    postgres:17-alpine
  ```

  Expected: prints a container id. Wait until ready:

  ```sh
  docker exec izipply-local-db pg_isready -U jobfill -d jobfill
  ```

  Repeat until it prints `accepting connections`.

Apply database migrations. From the `web/` folder (if you are in the repository root, `cd web`):

```sh
pnpm db:migrate
```

Expected: prints `Migrations applied.` and exits 0.

Start the web app from `web/`:

```sh
pnpm dev
```

This runs `next dev -H 127.0.0.1 -p 3400`. If 3400 is free, open <http://127.0.0.1:3400>. If you
chose another port, start it with the same bind address instead:

```sh
pnpm exec next dev -H 127.0.0.1 -p <web-port>
```

Leave this terminal running. Tell the person the address to open.

Expected and verification:

1. Check the health endpoint from another terminal:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<web-port>/api/health
   ```

   Expected: `204`. `503` means the web app cannot query Postgres.

2. Open <http://127.0.0.1:<web-port>> in the browser. Because of the development-only skip, Today
   opens without a sign-in page. Expected: the heading **Today** and the sidebar Today, Jobs, Add
   job, Analytics, Settings.
3. Click **Add job**, enter a company and role (for example `Fieldwork Labs` / `Staff Engineer,
   Platform`), click **Add job**. Expected: it opens the new job page with the company and role, and
   **Jobs** shows the card/row.
4. Reload the page. Expected: the job is still there (it lives in Postgres, not the browser).
5. Optional: connect the extension on this computer to the local server. In the web app Settings →
   **Connect a browser**, create a code; in the extension Settings (or welcome page) enter the server
   address `http://127.0.0.1:<web-port>` and the code. Localhost HTTP addresses are accepted by the
   extension; other addresses must be HTTPS. The code expires after 10 minutes and works once.
6. Optional: [web/README.md](web/README.md) covers the pages; Gmail is an optional add-on in section
   6.

To stop: press Ctrl+C in the web terminal. `pnpm db:up` data stays in the Docker volume until you
remove it; the separate container stays until removed (see "Uninstall" below).

When it fails:

- `docker info` permission denied → approve `sudo` for Docker or add the user to the docker group,
  then reopen terminal.
- `pnpm db:up` says port is already allocated → another Postgres uses 5434; use the separate
  container with a free port and update `DATABASE_URL` in `web/.env.local`.
- `pnpm db:migrate` says connection refused → container is not ready, wrong `<db-port>`, or
  `DATABASE_URL` still has the placeholder; check `docker ps` and the line, do not print the file.
- `pnpm db:migrate` says password authentication failed → `DATABASE_URL` must match
  `postgres://jobfill:jobfill@127.0.0.1:<db-port>/jobfill`.
- Port 3400 already in use → choose a free `<web-port>`, update `BETTER_AUTH_URL`, start with
  `pnpm exec next dev -H 127.0.0.1 -p <web-port>`.
- Page says cannot reach database or health returns 503 → Postgres is down or on the wrong port;
  check the container and restart the dev server after fixing `.env.local`.
- Stuck on sign-in page or redirected to `/sign-in` → `DEV_SKIP_SIGN_IN=1` is only honoured in
  development by `next dev`; make sure you are running `pnpm dev`/`next dev` and the env file is
  `web/.env.local` (not root `.env`).
- Gmail buttons fail → expected; Gmail is not configured in this path.

### Path 3: Self-hosted web app on a VPS or Raspberry Pi

What the person gets: the private web app on an HTTPS address, sign-in limited to their Google
account, optional Gmail replies, sync from browsers, MCP endpoint, and release updates. This is the
longest path; go slowly and get approval for every install, `sudo`, firewall change and cloud
resource.

Read [web/DEPLOY.md](web/DEPLOY.md) alongside this section. It has the full detail for the Compose
stack, backups, restore and updates. The steps below leave no gap, and the linked sections give the
reference detail.

**Important about Gmail and Google:** sign-in on a reachable server always needs a Google Cloud
OAuth client (only the owner's Google account may sign in; never weaken this). The current
production Compose file also requires Gmail/Cloud Pub/Sub settings because it always starts the
worker; starting it with missing Gmail settings fails before anything runs. So path 3 includes the
Google Cloud setup below even if they mainly want the job board. If they do not want to set up
Google Cloud, stop after path 1 or path 2.

#### 3.0 Prepare the server

Prerequisites and checks on the server (SSH into it):

```sh
uname -s
uname -m
git --version
docker version
docker compose version
docker buildx version
```

- VPS: Linux amd64 (`x86_64`) is supported; Debian is the documented base.
- Raspberry Pi 4 or 5: 64-bit Raspberry Pi OS, `uname -m` must be `aarch64`. 32-bit `armv7l` is
  unsupported.
- macOS/Windows as the server: unsupported and unverified.
- Install Git if missing. Install Docker Engine with the Compose and Buildx plugins from Docker's
  official Debian or Raspberry Pi OS instructions linked in [web/DEPLOY.md](web/DEPLOY.md#1-prepare-the-host).
  Ask approval before installing system packages. Never use `curl | sh`.
- Start Docker and check permissions:

  ```sh
  sudo systemctl enable --now docker
  docker info
  ```

  If `docker info` gives permission denied, add the user to the `docker` group (with approval) and log
  in again. Updates run as this user, so `sudo docker` is not enough. Do not continue until `docker
  version`, `docker compose version` and `docker buildx version` all succeed.

Use the standard layout `/opt/jobfill/app` so the update and backup scripts' defaults work. Ask
approval for `sudo` to create the directory owned by this user:

```sh
sudo install -d -m 0755 -o "$USER" -g "$(id -gn)" /opt/jobfill
git clone https://github.com/slimabbadi/izipply.git /opt/jobfill/app
cd /opt/jobfill/app
```

If they prefer another folder, clone there and remember to set `JOBFILL_APP_DIR` and
`JOBFILL_BACKUP_DIR` in the cron lines in [web/DEPLOY.md](web/DEPLOY.md#release-and-update) and
[web/DEPLOY.md](web/DEPLOY.md#back-up-and-restore); the rest of this guide uses the defaults.

Check the clone and pick the newest release tag for prebuilt images:

```sh
git status
git ls-remote --tags --refs origin 'v*' | sed 's#.*refs/tags/##' | sort -V | tail -n 1
```

Expected: clean checkout, and a tag such as `v0.3.9` (use whatever the command prints; releases are
public and images are published for amd64 and arm64). If the tag lookup is empty, check network and
that `origin` is `https://github.com/slimabbadi/izipply.git`.

Check out that tag, so the Compose file matches the images. This guide may be missing from an older
tag; keep reading the copy you already have.

```sh
git checkout <tag>
```

Create the root `.env` now, once. The next steps fill it in. `-n` keeps an existing file:

```sh
cp -n web/.env.example .env
chmod 600 .env
```

#### 3.1 Choose and prepare HTTPS access

Choose with the person (question 5). Tell them what only they can do in the console.

- **3A — Cloudflare Tunnel (default):**
  1. In the Cloudflare dashboard, add their domain (or use a domain already on Cloudflare) and wait
     until it is active.
  2. Open Cloudflare **Zero Trust → Networks → Tunnels**, create a **remotely managed** tunnel, and
     add a **published application** hostname such as `jobs.example.com`. Set the service URL to
     `http://web:3400` (the Compose service name). Copy the connector token; the person pastes it
     into `TUNNEL_TOKEN=` in the root `.env`, not into chat.
  3. Keep `COMPOSE_PROFILES=tunnel` in `.env`. No inbound ports need opening.
  Full reference: [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/).

- **3B — Caddy:**
  1. Point the domain's DNS A/AAAA record at the server's public IP.
  2. Open inbound TCP ports 80 and 443 in the host/provider firewall (approval required).
  3. Install Caddy from its official instructions for the OS (approval required; no `curl | sh`).
  4. In `.env`, clear `COMPOSE_PROFILES` (`COMPOSE_PROFILES=`) and set
     `CLIENT_IP_HEADER=x-forwarded-for`.
  5. After cloning, create `compose.loopback.yml` in the repository root so Caddy can reach the web
     container on the host's loopback:

     ```yaml
     services:
       web:
         ports:
           - "127.0.0.1:3400:3400"
     ```

     Leave this file local (untracked). `deploy/pi-update.sh` adds it to every Compose command
     automatically; include `-f compose.loopback.yml` after `-f docker-compose.prod.yml` in manual
     Compose commands.
  6. Put this in `/etc/caddy/Caddyfile`, replacing the hostname:

     ```caddyfile
     jobs.example.com {
         reverse_proxy 127.0.0.1:3400
     }
     ```

     Validate with `sudo caddy validate --config /etc/caddy/Caddyfile`, then reload/restart Caddy
     (`sudo systemctl reload caddy`). Caddy obtains a public certificate for the domain.
  Full reference: [Caddy reverse proxy](https://caddyserver.com/docs/quick-starts/reverse-proxy)
  and [web/DEPLOY.md](web/DEPLOY.md#other-https-options).

- **3C — Tailscale:**
  1. Install Tailscale on the server from the official instructions for the OS
     (<https://tailscale.com/download/linux>; approval required) and sign in with the person's
     account: `sudo tailscale up` prints a login URL for the person to open. Install Tailscale and
     sign in on every browser device that should reach izipply.
  2. In `.env`, clear `COMPOSE_PROFILES` (`COMPOSE_PROFILES=`) and set
     `CLIENT_IP_HEADER=x-forwarded-for`, the header Tailscale Serve sets.
  3. Create `compose.loopback.yml` exactly as in 3B in the repository root.
     `deploy/pi-update.sh` adds it automatically; include it in manual Compose commands.
  4. Run `tailscale serve --bg 3400` and note the printed HTTPS hostname, such as
     `https://<machine>.<tailnet>.ts.net`. Use that as the public address everywhere below; it
     only works from devices on the tailnet.
  Full reference: [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) and
  [web/DEPLOY.md](web/DEPLOY.md#other-https-options).

Let `PUBLIC_URL` mean the HTTPS address chosen and verified for this install
(`https://jobs.example.com` or the Tailscale HTTPS hostname). It must be HTTPS: production cookies
are secure-only and Google sign-in rejects mismatched redirects.

#### 3.2 Google Cloud setup for sign-in, Gmail and Pub/Sub

Tell the person you are opening the Google Cloud console; only they can sign in. They use the owner
Gmail account that will sign in to izipply. Walk through one screen at a time.

1. Go to <https://console.cloud.google.com> and create a project (or select one). Note the
   **Project ID** (not the display name).
2. In Cloud Shell or with `gcloud` on a computer, enable the two APIs (or use the console's
   **APIs & Services → Library**):

   ```sh
   gcloud config set project <PROJECT_ID>
   gcloud services enable gmail.googleapis.com pubsub.googleapis.com
   ```

3. Under **Google Auth Platform** (OAuth consent screen), choose **External**, add the owner Gmail
   address as a test user, and fill the app name and contact email. To publish the app, add a home
   page (`https://github.com/slimabbadi/izipply`) and privacy policy link
   (`https://github.com/slimabbadi/izipply/blob/master/PRIVACY.md`), then publish. While the app is
   in **Testing**, Google asks you to reconnect every 7 days; publishing avoids that. Follow
   [web/README.md](web/README.md#google-cloud-setup) for this screen's detail.
4. Create an OAuth client: **Credentials → Create credentials → OAuth client ID → Web application**.
   Add both exact authorized redirect URIs:

   - `https://<your-address>/api/auth/callback/google` (sign-in)
   - `https://<your-address>/api/gmail/callback` (Gmail)

   If the same client is also used for the local web app later, add the two
   `http://127.0.0.1:3400/...` equivalents there too, as listed in
   [web/README.md](web/README.md#google-cloud-setup).
5. The console shows the Client ID and Client secret. Have the person paste them into `GOOGLE_CLIENT_ID=`
   and `GOOGLE_CLIENT_SECRET=` in the root `.env` themselves, and put the owner Gmail address in
   `OWNER_EMAIL=`. Do not ask for them in chat.
6. In Cloud Shell, create the Pub/Sub topic, subscription and least-privilege service account for
   the worker (replace `<PROJECT_ID>`):

   ```sh
   gcloud config set project <PROJECT_ID>
   gcloud pubsub topics create gmail-events
   gcloud pubsub topics add-iam-policy-binding gmail-events \
     --member=serviceAccount:gmail-api-push@system.gserviceaccount.com --role=roles/pubsub.publisher
   gcloud pubsub subscriptions create jobfill-worker --topic=gmail-events --ack-deadline=60
   gcloud iam service-accounts create jobfill-worker
   gcloud pubsub subscriptions add-iam-policy-binding jobfill-worker \
     --member=serviceAccount:jobfill-worker@<PROJECT_ID>.iam.gserviceaccount.com --role=roles/pubsub.subscriber
   gcloud iam service-accounts keys create key.json \
     --iam-account=jobfill-worker@<PROJECT_ID>.iam.gserviceaccount.com
   ```

   These are the commands in [web/README.md](web/README.md#google-cloud-setup). If any resource
   already exists, skip the create command that says so; do not delete existing ones.
7. Download `key.json` from Cloud Shell to the person's computer (Cloud Shell's file download menu),
   then delete it in Cloud Shell with `rm key.json`. Copy it to the server over SSH (`scp
   key.json <user>@<server>:~/pubsub-key.json`) and on the server install it where the worker
   container's group (GID 1000 on a standard Docker install) can read it. Ask approval for `sudo`:

   ```sh
   sudo install -d -m 0700 /etc/jobfill
   sudo install -o root -g 1000 -m 0640 ~/pubsub-key.json /etc/jobfill/pubsub-key.json
   rm ~/pubsub-key.json
   ```

   If Docker remaps container IDs on this host, use the mapped worker group instead; see
   [web/DEPLOY.md](web/DEPLOY.md#2-add-the-public-address-and-google-credentials). The key file must
   exist before Compose starts; Compose mounts it read-only and refuses to create a host path.

#### 3.3 Configure the root `.env`

Work in `/opt/jobfill/app`, on the `.env` you created in 3.0. Do not copy the example over it
again: the person has already pasted values into it. Explain that you will generate the two random secrets straight into the file (run the secret
generation snippet from section 2 with `ENV_FILE=.env`, which sets `POSTGRES_PASSWORD` and
`BETTER_AUTH_SECRET`). After that, set these non-secret values in `.env`:

- `BETTER_AUTH_URL=https://<your-address>` (exact public HTTPS origin, no trailing path)
- `OWNER_EMAIL=<owner Gmail>` (the person fills this, or you set the address they gave)
- `GMAIL_TOPIC=projects/<PROJECT_ID>/topics/gmail-events`
- `PUBSUB_SUBSCRIPTION=projects/<PROJECT_ID>/subscriptions/jobfill-worker`
- `PUBSUB_KEY_FILE=/etc/jobfill/pubsub-key.json`
- `TIME_ZONE=<IANA zone>` if not `Europe/Berlin`
- `JOBFILL_TAG=<newest release tag from 3.0>` so Compose pulls prebuilt images instead of building
  on the server. (Without it, `up -d --build` builds from the checkout; that also works but is
  slower on a Pi.)
- For 3A: keep `COMPOSE_PROFILES=tunnel`; person has pasted `TUNNEL_TOKEN` into `.env`.
- For 3B: clear `COMPOSE_PROFILES=` and set `CLIENT_IP_HEADER=x-forwarded-for`.
- For 3C: the same two settings as 3B.
- Optional: `SITE_URL=https://<your-address>` if they want canonical/sitemap URLs on the public
  `/en` and `/de` pages.
- Optional model/monitoring variables can stay blank for now (section 6).

Have the person paste `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and (3A) `TUNNEL_TOKEN` into `.env`
themselves, or confirm they are in place. Check presence without printing values using the check
snippet in section 2 with the full key list; expected: every required key says `set`, and mode is
`600`. Check that `.env` is ignored by git (`git status --short` shows no `.env`).

Validate the Compose file with the real env before starting (include the loopback override for 3B
and 3C):

```sh
# 3A only:
docker compose -f docker-compose.prod.yml config >/dev/null
# 3B and 3C:
docker compose -f docker-compose.prod.yml -f compose.loopback.yml config >/dev/null
```

Expected: exit 0 with no output. If it names a missing variable, fill that line in `.env`; if it
complains about the bind source, the pubsub key path in `PUBSUB_KEY_FILE` is missing or not
absolute.

#### 3.4 Start the stack and verify

For 3A use `docker compose -f docker-compose.prod.yml`; for 3B/3C use
`docker compose -f docker-compose.prod.yml -f compose.loopback.yml`. The commands below write the
first form; add the override file for 3B/3C.

```sh
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d --no-build
docker compose -f docker-compose.prod.yml ps -a
docker compose -f docker-compose.prod.yml logs --tail=80 migrate web worker cloudflared
```

Expected:

- `pull` downloads `ghcr.io/slimabbadi/jobfill-web:<tag>`, `ghcr.io/slimabbadi/jobfill-worker:<tag>`,
  `postgres:17-alpine` and (3A) `cloudflare/cloudflared:2026.12.0` anonymously. No login is needed;
  these images are public. (For 3B/3C the `cloudflared` service is skipped by the profile and may
  not be pulled.)
- `ps -a` shows `db` healthy, `migrate` exited with code 0, `web` healthy, `worker` healthy, and for
  3A `cloudflared` healthy. PostgreSQL, the worker and the web app have no published ports; 3B/3C
  publish web only on `127.0.0.1:3400`.
- Logs show migrations applied, the web server listening, and the worker logging
  `izipply worker is running.` (the worker's health endpoint is `127.0.0.1:3401` inside its
  container).

Then verify from outside the server:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://<your-address>/api/health
```

Expected: `204` (`503` means web cannot reach Postgres; no response usually means tunnel/proxy or
DNS/Tailscale is not working).

Then run the read-only smoke check on the server and expect only `ok` lines and exit 0:

```sh
cd /opt/jobfill/app
deploy/pi-smoke.sh
```

It checks `/api/health` and the 401 answers of `/api/notifications` and `/api/sync` from inside the
web container on its own `PORT`, prints the web and worker version tags plus the live job and
applied migration counts from the db container, and writes nothing.

Open `https://<your-address>` in a browser. Expected: the sign-in page with **Sign in with Google**.
Sign in with the owner Google account. Expected: Today loads. If it says the account is not the
owner's, sign out and use the `OWNER_EMAIL` account. Then connect Gmail: Settings → Gmail →
**Connect Gmail**, choose the owner account, allow read-only Gmail access. Expected: back in
Settings with a connected message; within a check cycle Settings/System health shows the Gmail
watch, and Today can list replies for confirmation. If Google says the app is unverified, that is
expected for a personal OAuth app; continue with the owner account. If it is in Testing mode,
Google asks to reconnect every 7 days; publish the app to avoid that.

Connect a browser. In the web app Settings → **Connect a browser**, name the device, click **Create
code**. It shows the server address and a one-time code (8 characters, valid 10 minutes, one use).
In the extension, choose **Agree and connect** on the welcome page, or open **Settings** and enter
the address and code; expected: the page says the browser is connected and Settings shows the device
and last sync. Repeat with a new code for each browser. Verify sync both ways: add a job on the web
app, open the extension dashboard (or **Sync now**) and see it; add/mark a job in the extension and
see it on the web board. Never send the code or the running browser's device token in chat.

When it fails:

- `docker compose config` fails on a missing variable → that line is empty/placeholder in `.env`;
  the error names it. Re-run the presence check (never print values).
- `pull` fails with denied/unauthorized → check `JOBFILL_TAG` matches an existing release tag and
  the owner/name in the image is `ghcr.io/slimabbadi/jobfill-web` and `-worker`. Leaving
  `JOBFILL_TAG` unset and running `up -d --build` is the fallback, but it builds locally.
- `migrate` not exited 0 → read its logs (`logs migrate`); usually Postgres is unhealthy or
  `POSTGRES_PASSWORD` mismatch. Do not delete the `postgres` volume.
- `web` restarts/unhealthy → check `logs web`: wrong/missing `BETTER_AUTH_URL` (must be the exact
  HTTPS origin), missing `BETTER_AUTH_SECRET`, or DB connection; ensure `COMPOSE_PROFILES` matches
  the chosen access method.
- `worker` restarts/unhealthy → check the logs: missing/wrong `GMAIL_TOPIC`,
  `PUBSUB_SUBSCRIPTION`, `GOOGLE_APPLICATION_CREDENTIALS` mount (`PUBSUB_KEY_FILE` must exist and be
  readable by GID 1000), or Pub/Sub service account permissions. The worker requires all of these
  even before Gmail is connected.
- `cloudflared` restarts → `TUNNEL_TOKEN` wrong or missing; tunnel's published hostname must point to
  `http://web:3400`; check `logs cloudflared`. If `COMPOSE_PROFILES` was cleared, cloudflared is not
  started (expected for 3B/3C).
- `curl` health fails for 3A → tunnel hostname or DNS not active, connector unhealthy, or service
  URL wrong. For 3B → DNS/firewall/Caddy logs (`sudo journalctl -u caddy`), Caddyfile domain, and
  `compose.loopback.yml` included. For 3C → `tailscale status`, `tailscale serve status`, and the
  curl must be run on a device signed in to the tailnet.
- Sign-in redirect_uri_mismatch → the Google OAuth client's redirect URI must match
  `https://<your-address>/api/auth/callback/google` character for character and `BETTER_AUTH_URL`
  must equal `https://<your-address>`.
- Google refuses sign-in or stays on sign-in → `OWNER_EMAIL` must be the exact Google account
  email; the OAuth app's test user list must include it in Testing; cookies require HTTPS.
- Extension says it cannot reach the server or code fails → server address must be the exact HTTPS
  origin with no path; code expires in 10 minutes and dies after 5 wrong tries; create a new code.
  Behind Caddy/Tailscale make sure `CLIENT_IP_HEADER` matches the proxy if its headers differ;
  Cloudflare Tunnel uses default `cf-connecting-ip`.
- Gmail connected but not watching → worker not running/healthy; start or fix it; Settings →
  System health shows the Gmail watch state; check the service account can subscribe to
  `jobfill-worker` and the topic has the Gmail publisher binding.

## 6. Optional add-ons

Add these only after the chosen path works. Each is optional and can be removed later.

### Gmail replies on the local web app

The local web app (path 2) runs without Gmail. To add it, do the Google Cloud setup in 3.2 with
these local differences: use the existing or a new Google Cloud project; add these redirect URIs to
the OAuth client: `http://127.0.0.1:<web-port>/api/gmail/callback` and (if you want Google sign-in
instead of the dev skip later) `http://127.0.0.1:<web-port>/api/auth/callback/google`. Download the
service account key to `web/.secrets/pubsub-key.json` (mode 600; `web/.secrets/` is ignored by git;
never commit it) and delete it from Cloud Shell. Set in `web/.env.local`: `OWNER_EMAIL`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_TOPIC`, `PUBSUB_SUBSCRIPTION`, and
`GOOGLE_APPLICATION_CREDENTIALS=.secrets/pubsub-key.json` (relative to `web/`), keeping
`BETTER_AUTH_SECRET` unchanged (the refresh token is encrypted with a key derived from it; changing
the secret means reconnecting Gmail). The person pastes the client secret themselves; keep
`DEV_SKIP_SIGN_IN=1` only on this computer. Restart `pnpm dev`, then run in a second terminal from
`web/`:

```sh
pnpm worker
```

Expected: `izipply worker is running.` in the log; Settings → Gmail → **Connect Gmail** completes
and Settings shows the watch (worker logs show the watch and the first 12-month read). `pnpm worker`
requires `GMAIL_TOPIC`, `PUBSUB_SUBSCRIPTION` and `DATABASE_URL`; without the Google setup it exits
with a message saying which variable is missing. See [web/README.md](web/README.md#connect-gmail).
Gmail access is read-only (`gmail.readonly`); no mail is sent or changed.

### A model for sorting replies

Word matching is the default and costs nothing; it sends no mail to any model. To use a model, set
one of these in the server `.env` (for path 3, then recreate containers with `docker compose ... up
-d`) or `web/.env.local` (for path 2, restart dev and worker), and choose it in **Settings →
Sorting replies**:

- Jev via TypeSafe: `TYPESAFE_API_KEY=...` (optional `JEV_MODEL`, default `jev-latest`).
- Jev through OpenCode Go: `OPENCODE_API_KEY=...` (optional `JEV_MODEL`, default `jev-1.14`).
- Any OpenAI-compatible chat model: `AI_MODEL=...` plus `AI_API_KEY=...` (or `OPENCODE_API_KEY`) and
  usually `AI_BASE_URL=...`. `.env.example` includes an OpenCode example.

Ask the person for their own key or have them paste it into the env file; never ask in chat. Check
the provider's pricing before choosing; usage may cost money. At least one of word matching or a
model is always on; only mail naming a company on the board is sent to a model, and automated mail
and ignored senders are never sent. Full behaviour:
[web/README.md](web/README.md#how-emails-are-matched) and [PRODUCT.md](PRODUCT.md).

### MCP client

Full reference: [web/MCP.md](web/MCP.md). Two ways:

- **Remote (path 3 only):** In the web app Settings → **Device tokens**, enter a name (for example
  "MCP on laptop"), set **Token type** to **MCP client**, click create, and have the person copy the
  token while it is visible. Point the client at `https://<your-address>/api/mcp` with
  `Authorization: Bearer <token>`. With Claude Code:

  ```sh
  claude mcp add --transport http izipply https://<your-address>/api/mcp \
    --header "Authorization: Bearer <token>"
  ```

  Or in a JSON client config:

  ```json
  {
    "mcpServers": {
      "izipply": {
        "type": "http",
        "url": "https://<your-address>/api/mcp",
        "headers": { "Authorization": "Bearer <token>" }
      }
    }
  }
  ```

  Use HTTPS. Never give an MCP client a **Browser extension** token: that token can read and write
  every synced job without confirmation. An MCP token can only read and queue writes; queued
  additions/edits/deletes wait under **Agent suggestions** on Today for the owner to accept or
  dismiss.

- **Local stdio (path 2):** Runs on this computer against the local Postgres database, with no
  network listener. It needs the database up and migrated (path 2). Client config, with the absolute
  path to the repository's wrapper:

  ```json
  {
    "mcpServers": {
      "izipply": {
        "command": "/absolute/path/to/izipply/web/scripts/mcp",
        "env": { "DATABASE_URL": "postgres://jobfill:jobfill@127.0.0.1:<db-port>/jobfill" }
      }
    }
  }
  ```

  The wrapper loads `web/.env.local` when it exists; `DATABASE_URL` in the client environment wins.
  The client must support MCP form elicitation and shows the exact change for confirmation; without
  it, every write is refused. Keep the stdio server on a local database only: never point it at a
  shared or production database. See [web/MCP.md](web/MCP.md#run-it-locally-stdio).

### Backups

- **Extension (all paths):** Settings → **Export backup** downloads an
  `izipply-backup-YYYY-MM-DD.json` file containing profile, resume/cover letter, resume text, saved
  answers, jobs and settings. **Restore from backup** loads it into the extension. Weekly automatic
  backups go to `Downloads/jobfill-backups/` while the browser is running. Web app Settings → **Export
  your jobs** downloads JSON and CSV of the web job list (no emails or settings); **Import jobs**
  accepts the extension backup or web JSON. Uninstalling the extension or clearing browser data
  deletes its local data — export first.
- **Server (path 3):** The full procedure is
  [web/DEPLOY.md → Back up and restore](web/DEPLOY.md#back-up-and-restore). Summary of the working
  route: create a private Cloudflare R2 bucket `jobfill-backups` and a bucket-scoped API token; on the
  server install `age` and `rclone` (approval); write `/opt/jobfill/rclone.conf` mode 600; generate
  the age key pair on the owner's own computer (not the server), store the private key in a password
  manager and a second safe place, put only the public key in `/opt/jobfill/backup-age-recipients.txt`;
  run `/opt/jobfill/app/deploy/backup.sh` once by hand and check it ends with `backup finished`;
  add the nightly cron line from DEPLOY; and do the monthly restore test into a scratch database.
  Never lose the age private key: without it the encrypted backups cannot be decrypted. Also copy
  `.env`, the Pub/Sub key file and the tunnel token into a password manager.

### Monitoring

Follow [docs/MONITORING.md](docs/MONITORING.md). Summary: point an outside uptime monitor at
`https://<your-address>/api/health` (204 healthy, 503 database problem; it needs no sign-in and does
not check the worker); create healthchecks.io (or similar) checks for the worker by setting
`JOBFILL_WORKER_PING_URL` in `.env` and recreating containers, and for backups by putting
`JOBFILL_BACKUP_PING_URL=https://hc-ping.com/<id>` on the backup cron line; optionally set
`SENTRY_DSN` for error reports (nothing is sent unless set). Settings → **System health** shows the
release, database, queue counts, Gmail watch, and whether Sentry/heartbeat are configured.

## 7. Verification checklist, updates, backups and uninstall

### Final verification checklist

Give the person the checks for the path they chose; do not claim a check passed unless you saw it.

- **Path 1 (extension):**
  - `pnpm build` (or `pnpm build:firefox`) exited 0 and the manifest exists.
  - The extension is loaded in their browser, opens the dashboard, **Agree and use locally** was chosen, and a
    profile field saves.
  - The side panel or popup opens on an application page and shows the one next step, such as
    **Ready to fill this form**; it never submits.
  - An **Export backup** produces a JSON file; keep it somewhere safe.
- **Path 2 (local web app):**
  - `curl http://127.0.0.1:<web-port>/api/health` returns `204`.
  - Today, Jobs, Add job, Analytics and Settings load; an added job appears on Jobs and survives a
    reload.
  - `web/.env.local` is mode 600 and not tracked by git; it has `DEV_SKIP_SIGN_IN=1` only for this
    local dev server.
  - Extension sync, if connected, shows Connected and the same jobs on both sides.
- **Path 3 (server):**
  - `docker compose ... ps -a` shows db/web/worker healthy, migrate exited 0, and cloudflared
    healthy for 3A.
  - `curl https://<your-address>/api/health` returns `204`; sign-in with the owner Google account
    opens Today.
  - Gmail shows connected and watching in Settings; the worker log is running.
  - A browser paired with a one-time code shows Connected and syncs a new job both ways.
  - Only the chosen HTTPS entry point is reachable; no database or worker ports are published;
    `.env` mode 600 is untracked; `DEV_SKIP_SIGN_IN` is not set anywhere on the server.
  - Backups (if chosen) ran once, the age private key is stored off-server, and the update cron is
    installed if they want automatic updates.

### How to update

- **Extension:** in the repository folder run `git pull`, `pnpm install`, then `pnpm build` (or
  `pnpm build:firefox`). In Chrome/Edge/Brave open the extensions page and click the reload icon on
  izipply's card; in Firefox remove/reload the temporary add-on. Local data and jobs stay. Keep the
  clone folder at the same path.
- **Local web app:** `git pull`, `pnpm install`, then from `web/` run `pnpm db:migrate` and restart
  `pnpm dev`. The database volume keeps the jobs.
- **Server (3A, 3B, 3C):** [web/DEPLOY.md → Release and update](web/DEPLOY.md#release-and-update) explains the
  release workflow and `deploy/pi-update.sh`: it dumps the database to `backups/before-<tag>.dump`,
  checks out the newest release tag, sets `JOBFILL_TAG`, pulls images, restarts, waits for health
  and rolls back on failure. It then waits for a newer release or a manual
  `deploy/pi-update.sh <tag>` instead of retrying the failed one. For 3B/3C it adds `-f compose.loopback.yml` to every Compose command
  when that local file exists and checks `/api/health` on the published port from the host before
  counting the update healthy. With approval, add it to cron with the standard layout:

  ```cron
  */10 * * * * /opt/jobfill/app/deploy/pi-update.sh >> /opt/jobfill/update.log 2>&1
  ```

  Add it to the crontab of the user who owns `/opt/jobfill/app`, not root's: git refuses a folder that belongs
  to someone else. That user must be able to use Docker without `sudo`, so add them to the `docker` group first
  (`sudo usermod -aG docker <user>`, then log in again). Run it once manually and check `ps -a` and logs.

  For the **Update now** button inside izipply, run `sudo bash deploy/install-pi-updater.sh` once, with approval. See
  [web/DEPLOY.md → Update from inside izipply](web/DEPLOY.md#update-from-inside-izipply).

  A server set up with an older `deploy/pi-update.sh` still runs that old script for its first
  update, so keep `compose.loopback.yml` in the repository root and, after that update finishes,
  publish port 3400 once from the app folder (the fixed updater checked out by that update uses
  the override from then on):

  ```sh
  cd /opt/jobfill/app
  docker compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait
  ```

### Back up before uninstalling

- **Extension:** Removing/uninstalling the extension deletes its local data, including jobs and
  profile. First open Settings → **Export backup** and save the JSON file; also export CSV if
  wanted. To move to a new browser/computer, install the extension and use **Restore from backup**.
- **Local web app:** In Settings → **Export your jobs**, download JSON (and CSV if wanted). With
  `pnpm db:up`, `cd web && docker compose down` stops and removes the container/network but keeps
  the `jobfill_jobfill-data` volume; `docker compose down -v` deletes the data. With the separate
  container, `docker rm -f izipply-local-db` keeps the `izipply-local-db-data` volume;
  `docker volume rm izipply-local-db-data` deletes it. Delete `web/.env.local` only after exporting.
- **Server:** export jobs from web Settings, make sure a backup succeeded, and save `.env`, the
  Pub/Sub key file, the tunnel token, and the age private key (off-server) somewhere safe. Stop with
  `docker compose -f docker-compose.prod.yml down` (add `-f compose.loopback.yml` for 3B/3C). This
  keeps the `jobfill-prod_postgres` volume; `down -v` deletes the database and all jobs. Remove the
  update/backup cron lines. In the web app Settings disconnect Gmail first (it revokes the refresh
  token and deletes downloaded mail); in Google Cloud delete the OAuth client, Pub/Sub topic,
  subscription and service account key when no longer needed; in Cloudflare delete the tunnel (and
  R2 bucket/token if used); in Tailscale remove the server and devices if used. Do not delete the
  database volume until the backup restore test has succeeded.

### Troubleshooting quick reference

- Wrong versions: `node -v` must be 24 or >= 26 (26 recommended), `pnpm -v` should be `11.11.0`; use
  `pnpm install` (not npm/yarn).
- Ports in use: check `docker ps -a` and `ss -ltnp` (Linux) or `lsof -iTCP -sTCP:LISTEN` (macOS);
  choose free ports instead of stopping someone else's service.
- Extension on Firefox: must be re-loaded from `about:debugging` after each Firefox restart; no
  signed build is provided.
- Web app redirects to sign-in when you expected local dev: confirm `pnpm dev` (development mode)
  and `DEV_SKIP_SIGN_IN=1` in `web/.env.local`; never put it on a server.
- Extension data gone after reloading/removing the unpacked extension: storage belongs to the
  extension id/path; restore the exported JSON backup in Settings.
- Server logs: `docker compose -f docker-compose.prod.yml logs --tail=100 web worker migrate` (add
  `cloudflared` for 3A). Health: `/api/health` needs no sign-in.
- Always quote the actual error from the logs when asking the person for help, with secrets
  redacted.

### Closing handover summary

End with a short plain-language summary the person can keep. Include:

- What is installed: extension (which browser, built from which repository folder) and, if chosen,
  the local web app or server (host, path, release tag/version).
- Where to find it: browser extension icon/dashboard, local address such as
  `http://127.0.0.1:<port>`, or the HTTPS address `https://<your-address>`. Mention how to sign in
  (owner Google account) or that local dev skips sign-in.
- What was connected: extension-local only, local sync, server sync, Gmail connected/watching or
  not, MCP client if configured.
- How to update: the commands or cron line for the chosen path.
- Where data and backups are: browser local storage + exported backup path, local Postgres volume,
  or server volume + backup destination; warn that removing the extension or database volume
  without a backup loses data.
- What is optional and still left: Gmail, model sorting, MCP, server backups, monitoring, automatic
  updates.
- Do not include any secret value, token, code, password or key in the summary.
