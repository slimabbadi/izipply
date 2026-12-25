<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/ui/brand/lockup.svg">
    <img src="src/ui/brand/lockup-light-ui.svg" alt="izipply" width="199">
  </picture>
</h1>

**Open-source job application autofill and tracker.** Save your details once, fill application
forms with a keypress, and keep every job you applied to on one board.

[![Release build](https://github.com/slimabbadi/izipply/actions/workflows/release.yml/badge.svg)](https://github.com/slimabbadi/izipply/actions/workflows/release.yml)
[![Release](https://img.shields.io/github/v/release/slimabbadi/izipply)](https://github.com/slimabbadi/izipply/releases)
[![License: AGPL-3.0-only](https://img.shields.io/github/license/slimabbadi/izipply)](LICENSE)

![The izipply Jobs board in the web app: six example jobs across To send, Applied, Interviewing, Offer and Rejected](docs/images/web-board.png)

Installing this for someone? AI agents should follow [SETUP-AGENT.md](SETUP-AGENT.md).

## What it does

izipply fills job applications from a profile you save once, tracks every job you apply to, and
keeps the list on your own computer or your own server.

- **Local-first and private.** The browser extension works without an account, server or AI. Your
  profile, resume, cover letter and saved answers stay in your browser, and so does the job list
  unless you choose to sync.
- **Never submits for you.** izipply fills fields, marks required ones it cannot answer, and leaves
  the submit button to you. A status change suggested from Gmail waits for your confirmation.
- **Your own server when you want sync.** Run the private web app yourself on a VPS or a 64-bit
  Raspberry Pi. Gmail is read-only, and a model is contacted only if you choose one.
- **German and English.** Field labels, Ja/Nein answers, German date formats and German applicant
  tracking systems such as Personio, softgarden, JOIN, Recruitee and others are matched in both
  languages.

## Set it up with your AI agent

Paste this into your coding agent:

```text
Set up izipply for me from https://github.com/slimabbadi/izipply. Read SETUP-AGENT.md in the repository and follow it, explaining each step before you do it.
```

The agent will check what is already installed, ask what you want, and walk you through the
extension, a local web app, or a server. Start with the extension-only path: it needs no account or
server. The full installer instructions live in [SETUP-AGENT.md](SETUP-AGENT.md).

## Install the extension

Download [izipply-chrome.zip](https://github.com/slimabbadi/izipply/releases/latest/download/izipply-chrome.zip)
from the latest release for Chrome, Edge or Brave, and unzip it. Keep the folder: the browser runs
izipply from it. Then:

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and turn on
   **Developer mode**.
2. Click **Load unpacked** and pick the unzipped folder.
3. The dashboard opens on its welcome page. It lists what izipply reads and saves, and izipply does
   nothing until you agree. Choose **Agree and use locally**, then fill in your Profile and add your resume.

To update, replace the files in the same folder with the new download and click the reload icon on
izipply's card on the extensions page. Don't remove the extension or load it from another folder:
your saved data belongs to that install.

On Linux, `scripts/update-extension.sh <folder>` replaces the files for you when a newer release is
out, checks them against the release's checksum, and shows a notification asking for the reload. Run
it from a timer or cron to keep up with every release.

### Build from source

Requires git, Node 24 or 26 and pnpm 11.11.0.

```sh
git clone https://github.com/slimabbadi/izipply.git
cd izipply
pnpm install
pnpm build
```

Then load the `dist/chrome-mv3` folder with the same three steps.

Firefox has no permanent build: run `pnpm build:firefox`, open `about:debugging#/runtime/this-firefox`,
choose **Load Temporary Add-on** and pick `dist/firefox-mv2/manifest.json`. It unloads when Firefox
closes.

After rebuilding, click the reload icon on izipply's card on the extensions page. For the local web
app and self-hosting, see [web/README.md](web/README.md) and the [deployment guide](web/DEPLOY.md).

## Three parts

izipply has three parts, and you can use as many as you want:

| Part | What it does | Needs |
| --- | --- | --- |
| **Browser extension** | Fills application forms from your saved profile and answers, tracks each job from *Filled, not sent* to *Applied*, and keeps a local dashboard with Jobs, Profile, Saved answers, Tools and Settings. It never submits for you. | Nothing. No AI, account, server or weekly limit. |
| **Self-hosted web app** | A private, single-owner home for your job list: Home with what needs you today, a Jobs board, a Calendar, one page per job, Add job, Analytics, Trash, schedule, and optional Gmail replies sorted by word matching or a model you choose. Syncs with the extension. | Your own server, a VPS or a 64-bit Raspberry Pi, or a local Docker setup to try it. See the [deployment guide](web/DEPLOY.md). |
| **MCP server** | Lets an AI assistant search and read your jobs. Additions, edits and deletes wait for you to accept them on Home. | The web app. See [web/MCP.md](web/MCP.md). |

![The izipply extension's local Jobs board with the same six example jobs](docs/images/extension-jobs.png)

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-fill-dark.png">
  <img src="docs/images/how-it-works-fill-light.png" alt="Filling a form: your profile, résumé and saved answers stay in the browser; izipply reads the form's fields and labels in German and English; each field gets a value with its source in Last fill; you press send because izipply never submits; the job lands on your board as Filled, not sent, and the board tracks what you send.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-replies-dark.png">
  <img src="docs/images/how-it-works-replies-light.png" alt="Replies: Gmail is read-only; the worker on your server matches each reply to a job and sorts it into a rejection, interview, offer or receipt; you accept or ignore each suggestion under Replies to check; the accepted status and the email join the job's timeline on the board, and nothing changes without your accept.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-data-dark.png">
  <img src="docs/images/how-it-works-data-light.png" alt="Where your data lives: the browser extension works locally first, with profile, résumé and saved answers never leaving the browser; sync sends the job list to your own server (Docker and Postgres, on a VPS or Raspberry Pi), which serves the web app; Gmail is read read-only and an optional model gets only mail that names a company on your list.">
</picture>

## How it works day to day

- **Fill:** press `Alt+Shift+F` on an application form, or click the fill button in the popup or
  side panel (the toolbar icon opens the side panel in Chrome; the corner menu or Settings can use
  the popup instead). Filled fields get a green outline; required fields izipply cannot answer get
  an amber one. It never submits for you.
- **Check what it did:** **Review last fill** shows what changed, what was left alone and why, and
  what waits for your confirmation, without showing your saved values.
- **Track:** filling a form adds the job as *Filled, not sent*; submitting moves it to *Applied*.
  Drag cards between columns, add a job by its link, or select several jobs for bulk moves and
  deletes with undo.
- **Reuse answers:** answers you type to questions your profile does not cover are saved and reused
  on the next form. Edit them under Saved answers.
- **Resume fit:** add or paste your resume text on Profile to see which requirements a posting does
  not mention. It runs in the browser and is never synced.
- **Home and the board:** the web app shows on Home only what needs you today: replies to check,
  follow-ups, deadlines, interviews and applications that went quiet; the Jobs board and a page per job with notes, posting text, contacts,
  schedule and interview preparation; plus Analytics.
- **Calendar:** when you applied, interviews, deadlines and follow-ups in one place, plus entries you add,
  edit or delete yourself. When a job email carries a calendar invitation, izipply offers to add the
  interview; nothing is added until you accept.
- **Backups:** the extension saves a backup every week to `Downloads/jobfill-backups/`, and
  Settings has export, restore and CSV. Uninstalling the extension deletes its data, so export
  before removing it.

The detailed guide to every feature, shortcut and field panel is in [docs/USAGE.md](docs/USAGE.md).
The web app has its own detail in [web/README.md](web/README.md).

![Home in the web app with example data: three replies to check, one of them an email that reads like a rejection but carries an interview invite, and the next follow-up below](docs/images/web-home.png)

![A job page in the web app for the example job Product Engineer at Kestrel Health](docs/images/web-job.png)

## Optional add-ons

- **Gmail replies:** the web app can read Gmail read-only and suggest replies and status changes;
  nothing changes until you confirm. Word matching is the default and sends nothing. You can choose
  Jev (TypeSafe or OpenCode Go) or an OpenAI-compatible chat model in Settings instead; only mail
  naming a company on your list is sent to a model.
- **MCP client:** connect an AI assistant over `/api/mcp` on your server or a local stdio server.
  Remote writes wait under **Agent suggestions** on Home; local stdio writes ask in the client.
  See [web/MCP.md](web/MCP.md).
- **Backups and monitoring:** an encrypted nightly database backup to Cloudflare R2, uptime and
  heartbeat checks, and optional Sentry error reports. See [web/DEPLOY.md](web/DEPLOY.md) and
  [docs/MONITORING.md](docs/MONITORING.md).

## Privacy in brief

Your profile, resume, cover letter, saved answers and jobs stay in your browser by default. If you
turn on sync, the job list and your accent colour go to the izipply server you run. On your server,
Gmail is read read-only to suggest replies; downloaded mail is kept in your own database and unfiled
mail is deleted after 12 months. No data is sold, used for advertising, or used to train AI models.
Read the full [privacy policy](PRIVACY.md).

## Documentation

- [SETUP-AGENT.md](SETUP-AGENT.md): the installer guide an AI agent follows, with every path, check, update and uninstall step.
- [docs/USAGE.md](docs/USAGE.md): the detailed user reference for filling, the panel, tracking, tools and backups.
- [web/README.md](web/README.md): the web app locally, Gmail setup, analytics, schedule, posting text and sorting replies.
- [web/DEPLOY.md](web/DEPLOY.md): self-hosting on a VPS or Raspberry Pi: Docker Compose, Cloudflare Tunnel, Caddy, Tailscale, backups, restore and updates.
- [web/MCP.md](web/MCP.md): the MCP server, local stdio and remote HTTP, tools and approval queue.
- [docs/MONITORING.md](docs/MONITORING.md): uptime checks, heartbeats, Sentry and logs.
- [PRIVACY.md](PRIVACY.md): what is stored and where.
- [PRODUCT.md](PRODUCT.md): product boundaries and what syncs.

## Development

```sh
pnpm dev         # Chrome with live reload
pnpm test        # field matching and job detection tests
pnpm typecheck
pnpm check:fast  # while editing and before most pushes: types, plus lint and tests for what changed
pnpm check       # workspace typechecks, lint, Pi update fixtures and unit tests
pnpm check:full  # also rebuild the extension, run browser tests and check bundle size
```

The Pi fixtures use Bash and Linux tools including `flock`. Browser tests (`pnpm e2e`) need Docker
and Playwright Chromium (`pnpm exec playwright install chromium`). Stop any dev server in `web/`
first. The tests start their own server and a disposable Postgres database. Visual regression
baselines run in CI and through `pnpm e2e:visual` (Docker); regenerate them with
`pnpm e2e:visual:update`.

The fill logic is in `src/lib/fill.ts` (finding fields, reading labels, setting values) and
`src/lib/fields.ts` (which label means which profile field). To support a new wording, add to the
rules in `fields.ts` and a case to `tests/fill.test.ts`. The web app is Next.js with Postgres via
Drizzle; the extension is WXT with React; shared types and UI live in `src/`.

## Contributing

Issues and pull requests are welcome at <https://github.com/slimabbadi/izipply>. Read
[AGENTS.md](AGENTS.md), [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) first, fill in the
[PR template](.github/pull_request_template.md), and follow the [local verification plan](docs/agent-checks.md#local-verification) before opening a pull request.
Changes that touch sync must update the "What syncs" section of `PRODUCT.md`; new migrations and
changes to the guards follow the checks described in `AGENTS.md`. `pnpm install` enables the
pre-push hook, which refuses pushes of the checked-out commit that fail the type check or lint.
A clean checkout can reuse the successful typecheck and lint pair from `pnpm check` or `pnpm check:fast` in the same worktree.
The hook compares source and generated types, installed dependency metadata, Node and pnpm versions.
Missing or mismatched evidence runs both checks. CI always runs its own checks on every pull request.

## License

izipply is licensed under [AGPL-3.0-only](LICENSE). You can self-host it and modify it. If you run a
modified version as a network service, you must offer its source code to the users of that service.
