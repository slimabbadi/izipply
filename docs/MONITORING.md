# Monitor izipply on a Raspberry Pi

This assumes the setup in [web/DEPLOY.md](../web/DEPLOY.md). Run the commands from the repo root.
Everything here is optional. **Settings → System health** shows the release, database latency and
size, queue counts, the Gmail watch, and whether Sentry and the worker heartbeat are configured.
"Configured" means the variable is set, not that the last report or ping arrived.

A monitor that runs on the Pi goes down with the Pi, so use outside services for alerts.

| What fails | What tells you |
| --- | --- |
| Pi, tunnel, web app or database | Uptime check on `/api/health` |
| Nightly backup | Backup heartbeat |
| Gmail worker | Worker heartbeat |
| An error reported by the app | Sentry |

## Uptime check

`GET /api/health` needs no sign-in. It answers `204` when the web app can query the database and
`503` when it can't. It does not check the worker.

Point an outside monitor such as UptimeRobot or Better Stack at
`https://jobs.example.com/api/health`, every 5 minutes, alerting after two failures so that an
update's restart doesn't page you. Cloudflare's own Health Checks do the same on paid plans.

With Tailscale-only access an outside monitor can't reach the address. Rely on the two heartbeats
instead.

## Public website and demo

`.github/workflows/site-watch.yml` runs every 4 hours and by hand. It runs
`scripts/site-watch.mjs`, which checks the public pages, `/board` (must stay `404`), the `/en/demo`
redirect and the demo page's `Applied` status group. Each request has a 20 second timeout. When a
URL fails, the script waits 2 minutes and checks only the failed URLs again, so a blip or a deploy
in progress opens nothing.

A second failure opens or updates the issue "A live site is failing" with the failing URLs; a
healthy run comments on and closes it. The repository is public, so the issue lists only URLs and
expected results, never response bodies, cookies or headers. GitHub disables scheduled workflows in
public repositories after 60 days without repository activity.

## Heartbeats (dead-man's switch)

A heartbeat alerts when a job **stops** reporting, which also catches a dead cron or a powered-off
Pi. Create two checks at [healthchecks.io](https://healthchecks.io) (the free plan is enough) or a
similar service. Treat each ping URL as a secret and keep it out of the repo.

### Backup

Set the period to 1 day with a few hours of grace. Add the URL to the backup's cron line:

```sh
0 2 * * * JOBFILL_BACKUP_PING_URL=https://hc-ping.com/<id> /opt/jobfill/app/deploy/backup.sh >> /opt/jobfill/backup.log 2>&1
```

`deploy/backup.sh` pings only after the dump, upload and pruning all succeeded.

### Gmail worker

Use a second check with a period of 1 hour and 30 minutes of grace, since the worker checks Gmail
at least hourly. Set it in the root `.env`, then recreate the containers:

```sh
JOBFILL_WORKER_PING_URL=https://hc-ping.com/<other-id>
```

```sh
docker compose -f docker-compose.prod.yml up -d
```

## Error reports (Sentry)

Create a Node.js project at [sentry.io](https://sentry.io) and copy its DSN into the root `.env`,
then recreate the containers as above:

```sh
SENTRY_DSN=https://<key>@<org>.ingest.sentry.io/<project>
```

Without `SENTRY_DSN` nothing is sent and reporting costs nothing. With it, a report holds the error
type, message, stack, release and a few tags. Passwords and query strings in URLs, bearer tokens,
named secrets and failed-query values are removed first. That filter works on patterns, so an error
message can still quote something from your data. Leave the DSN unset if nothing may leave the Pi.

A report that can't be delivered is logged as `sentry.unreachable` or `sentry.rejected` and dropped.
There is no retry, so Sentry is no substitute for the logs.

## Logs

Structured entries are one JSON object per line with `ts`, `level`, `service`, `version` and
`event`. Other lines are plain text, and the `jq` filters below skip them. Install it with
`sudo apt install jq`.

```sh
# Errors and warnings from the last day
docker compose -f docker-compose.prod.yml logs --no-log-prefix --since 24h web worker \
  | jq -cR 'fromjson? | objects | select(.level == "error" or .level == "warn")'

# Follow one kind of event
docker compose -f docker-compose.prod.yml logs --no-log-prefix -f web worker \
  | jq --unbuffered -cR 'fromjson? | objects | select((.event // "") | startswith("heartbeat."))'

# Everything, including plain-text lines
docker compose -f docker-compose.prod.yml logs --since 1h web worker
```

Docker's default log driver never rotates, which can fill an SD card. Set a limit in
`/etc/docker/daemon.json` (merge it with what is already there):

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
```

Then restart Docker and recreate the containers, because the limit applies only to new ones:

```sh
sudo systemctl restart docker
docker compose -f docker-compose.prod.yml up -d --force-recreate
```

## Check that alerts arrive

An alert you have never received is a guess. Once set up:

1. Stop the web app with `docker compose -f docker-compose.prod.yml stop web` until the uptime
   alert arrives, then `docker compose -f docker-compose.prod.yml start web`.
2. Stop the worker for longer than its period and grace, then start it again.
3. Pause the backup cron line for one night.
