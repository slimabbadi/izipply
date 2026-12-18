#!/usr/bin/env bash
# Reproduces a demo server frozen between requests while it holds Postgres connections: starts a
# throwaway Postgres 17, opens 3 connections through the real DemoPool, pauses the process for
# longer than idle_session_timeout, and checks Postgres closed all 3 connections and the resumed
# process can query again. Needs Docker and takes about 20 seconds. Runs in CI when demo connections,
# this check or its dependencies change; not part of `pnpm check`.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
container="izipply-demo-freeze-$$-$RANDOM"
runner_pid=

free_port() {
  node -e 'const server = require("node:net").createServer(); server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => console.log(port)); });'
}

cleanup() {
  if [[ -n $runner_pid ]] && kill -0 "$runner_pid" 2>/dev/null; then
    kill -CONT "$runner_pid" >/dev/null 2>&1 || true
    kill -TERM "$runner_pid" >/dev/null 2>&1 || true
    wait "$runner_pid" 2>/dev/null || true
  fi
  docker rm --force --volumes "$container" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

port=$(free_port)
if [[ ! $port =~ ^[0-9]+$ ]]; then
  echo "Could not choose a free local port." >&2
  exit 1
fi

docker run --detach --rm --name "$container" --label jobfill-demo-freeze-check=1 \
  --memory 1g --publish "127.0.0.1:${port}:5432" \
  --env POSTGRES_USER=jobfill --env POSTGRES_PASSWORD=jobfill --env POSTGRES_DB=jobfill \
  mirror.gcr.io/library/postgres:17-alpine -c fsync=off >/dev/null

ready=
for _ in $(seq 1 120); do
  if docker exec "$container" pg_isready --host 127.0.0.1 --username jobfill >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.5
done
if [[ -z $ready ]]; then
  echo "Throwaway Postgres did not become ready." >&2
  docker logs "$container" >&2 || true
  exit 1
fi

client_connections() {
  docker exec "$container" psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 --no-psqlrc -q -At -c \
    "select count(*) from pg_stat_activity where application_name <> 'psql' and backend_type = 'client backend'"
}

(
  cd "$root/web"
  exec env JOBFILL_DEMO=1 DEMO_DATABASE_URL_UNPOOLED="postgres://jobfill:jobfill@127.0.0.1:${port}/jobfill" \
    DATABASE_URL= node --import tsx scripts/demo-freeze-check.ts
) >"$work/runner.log" 2>&1 &
runner_pid=$!

for _ in $(seq 1 600); do
  if grep -q '^before ' "$work/runner.log" 2>/dev/null; then
    break
  fi
  if ! kill -0 "$runner_pid" 2>/dev/null; then
    echo "The demo freeze runner exited before opening connections:" >&2
    cat "$work/runner.log" >&2 || true
    exit 1
  fi
  sleep 0.1
done
if ! grep -q '^before ' "$work/runner.log"; then
  echo "The demo freeze runner did not open its connections." >&2
  cat "$work/runner.log" >&2 || true
  exit 1
fi

before=$(client_connections)
echo "connections while running: $before"
if [[ $before != 3 ]]; then
  echo "Expected 3 demo connections before pausing, got $before." >&2
  cat "$work/runner.log" >&2 || true
  exit 1
fi

kill -STOP "$runner_pid"
sleep 12

paused=$(client_connections)
echo "connections after 12s paused: $paused"
if [[ $paused != 0 ]]; then
  echo "Expected 0 demo connections while paused, got $paused." >&2
  cat "$work/runner.log" >&2 || true
  exit 1
fi

kill -CONT "$runner_pid"
kill -USR2 "$runner_pid"
set +e
wait "$runner_pid"
status=$?
set -e
runner_pid=
cat "$work/runner.log"

if [[ $status != 0 ]] || ! grep -q '^after thaw ' "$work/runner.log"; then
  echo "The resumed demo runner failed (exit $status)." >&2
  exit 1
fi
