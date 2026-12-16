#!/usr/bin/env bash
# Runs deploy/pi-readonly-role.sql against a throwaway postgres:17-alpine container and checks
# the jobfill_ro role's read-only permissions, secret-column exclusions and default privileges.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
container="jobfill-ro-test-$$-$RANDOM"
cleanup() {
  docker rm --force --volumes "$container" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

docker run --detach --rm --name "$container" --label jobfill-deploy-test=1 \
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
  echo "throwaway postgres did not become ready" >&2
  docker logs "$container" >&2 || true
  exit 1
fi

owner() { # sql
  docker exec "$container" psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 --no-psqlrc -q -At -c "$1"
}
ro() { # sql
  docker exec "$container" psql -U jobfill_ro -d jobfill -v ON_ERROR_STOP=1 --no-psqlrc -q -At -c "$1"
}
expect_ro() { # label expected sql
  local actual
  if ! actual=$(ro "$3" 2>&1); then
    echo "jobfill_ro query failed: $1: $actual" >&2
    exit 1
  fi
  if [[ $actual != "$2" ]]; then
    echo "$1: expected [$2], got [$actual]" >&2
    exit 1
  fi
}
expect_ro_refused() { # label sql
  local out
  if out=$(ro "$2" 2>&1); then
    echo "$1 unexpectedly succeeded" >&2
    exit 1
  fi
  grep -qiE 'permission denied|read-only transaction' <<<"$out" || {
    echo "$1 failed with the wrong error: $out" >&2
    exit 1
  }
}

owner "
CREATE SCHEMA drizzle;
CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text);
CREATE TABLE jobs (
  id text PRIMARY KEY,
  company text NOT NULL,
  title text NOT NULL,
  status text NOT NULL,
  applied_at timestamptz,
  deleted_at timestamptz
);
CREATE TABLE status_events (
  id text PRIMARY KEY,
  job_id text NOT NULL REFERENCES jobs(id),
  status text NOT NULL,
  at timestamptz NOT NULL
);
CREATE TABLE superseded_status_events (
  job_id text NOT NULL REFERENCES jobs(id),
  status text NOT NULL,
  at timestamptz NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (job_id, status, at)
);
CREATE TABLE gmail_account (
  id text PRIMARY KEY,
  email text NOT NULL,
  refresh_token text NOT NULL,
  listed_until timestamptz,
  searched_from timestamptz,
  last_run_at timestamptz,
  last_success_at timestamptz,
  paused_until timestamptz,
  history_id text,
  watch_expires_at timestamptz,
  problem text NOT NULL DEFAULT '',
  needs_reauth boolean NOT NULL DEFAULT false
);
CREATE TABLE device_tokens (
  id text PRIMARY KEY,
  hash text NOT NULL,
  name text NOT NULL,
  scope text NOT NULL DEFAULT 'sync',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE TABLE pairing_codes (
  id text PRIMARY KEY,
  hash text NOT NULL,
  device_name text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  token_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE calendar_feeds (
  id text PRIMARY KEY,
  hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_fetched_at timestamptz
);
INSERT INTO jobs VALUES
  ('j1', 'Acme', 'Developer', 'applied', '2026-01-10T10:00:00Z', NULL),
  ('j2', 'Beispiel GmbH', 'Engineer', 'interviewing', '2026-01-05T10:00:00Z', NULL),
  ('j3', 'Nordlicht AG', 'Analyst', 'applied', '2026-01-01T10:00:00Z', NULL);
INSERT INTO status_events VALUES
  ('e1', 'j1', 'applied', '2026-01-10T10:00:00Z'),
  ('e2', 'j2', 'applied', '2026-01-05T10:00:00Z'),
  ('e3', 'j2', 'offer', '2026-01-20T10:00:00Z'),
  ('e4', 'j3', 'applied', '2026-01-03T10:00:00Z');
INSERT INTO superseded_status_events VALUES ('j1', 'applied', '2026-01-10T10:00:00Z', 'corrected');
INSERT INTO gmail_account (id, email, refresh_token) VALUES ('g1', 'owner@example.com', 'sealed-secret');
INSERT INTO device_tokens (id, hash, name) VALUES ('d1', 'token-hash', 'laptop');
INSERT INTO pairing_codes (id, hash, device_name, expires_at) VALUES ('p1', 'pair-hash', 'phone', now());
INSERT INTO calendar_feeds (id, hash) VALUES ('c1', 'feed-hash');
"

# The script is idempotent and needs no password on the local socket.
docker exec -i "$container" psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 -q <"$root/deploy/pi-readonly-role.sql"
docker exec -i "$container" psql -U jobfill -d jobfill -v ON_ERROR_STOP=1 -q <"$root/deploy/pi-readonly-role.sql"

expect_ro 'role attributes' 't|f|f|f|4' \
  "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolconnlimit FROM pg_roles WHERE rolname = 'jobfill_ro'"
expect_ro 'default read-only' 'on' 'SHOW default_transaction_read_only'
expect_ro 'statement timeout' '15s' 'SHOW statement_timeout'

# Normal tables are readable; writes are not.
expect_ro 'read jobs' '3' 'SELECT count(*) FROM jobs'
expect_ro 'read safe column' 'owner@example.com' \
  'SELECT email FROM gmail_account LIMIT 1'
expect_ro 'read drizzle migrations' '0' 'SELECT count(*) FROM drizzle.__drizzle_migrations'
expect_ro_refused 'insert job' "SET default_transaction_read_only = off; INSERT INTO jobs (id, company, title, status) VALUES ('j4', 'X', 'Y', 'applied')"
expect_ro_refused 'update job' "SET default_transaction_read_only = off; UPDATE jobs SET status = 'rejected'"
expect_ro_refused 'delete job' "SET default_transaction_read_only = off; DELETE FROM jobs"
expect_ro_refused 'insert drizzle row' "SET default_transaction_read_only = off; INSERT INTO drizzle.__drizzle_migrations (hash) VALUES ('x')"
expect_ro_refused 'create drizzle table' 'SET default_transaction_read_only = off; CREATE TABLE drizzle.extra (id integer)'
expect_ro_refused 'create public table' 'SET default_transaction_read_only = off; CREATE TABLE public.extra (id integer)'

# Secret columns cannot be read; the other columns on those tables still can.
for secret in 'gmail_account refresh_token' 'device_tokens hash' 'pairing_codes hash' 'calendar_feeds hash'; do
  table=${secret% *}
  column=${secret#* }
  expect_ro_refused "secret $table.$column" "SELECT $column FROM $table"
done
expect_ro 'read device token name' 'laptop' 'SELECT name FROM device_tokens'

# A table created by jobfill after the script ran is readable through default privileges.
owner 'CREATE TABLE late_table (id integer); INSERT INTO late_table VALUES (7)'
expect_ro 'read late table' '7' 'SELECT id FROM late_table'

# The example queries run through pi-query.sh unchanged.
for query in "$root"/deploy/queries/*.sql; do
  if ! JOBFILL_DB_CONTAINER="$container" bash "$root/deploy/pi-query.sh" "$query" >"$work.out" 2>"$work.err"; then
    echo "example query failed: $query" >&2
    cat "$work.err" >&2
    exit 1
  fi
done
JOBFILL_DB_CONTAINER="$container" bash "$root/deploy/pi-query.sh" \
  "$root/deploy/queries/status-disagrees-newest-event.sql" >"$work.out"
grep -q '^j2 | Beispiel GmbH | Engineer | interviewing | offer |' "$work.out"
JOBFILL_DB_CONTAINER="$container" bash "$root/deploy/pi-query.sh" \
  "$root/deploy/queries/applied-event-after-applied-at.sql" >"$work.out"
grep -q '^j3 | Nordlicht AG | Analyst |' "$work.out"
JOBFILL_DB_CONTAINER="$container" bash "$root/deploy/pi-query.sh" \
  "$root/deploy/queries/superseded-events-still-present.sql" >"$work.out"
grep -qx 'corrected | 1 | 1' "$work.out"

echo 'pi-readonly-role fixture cases passed'
