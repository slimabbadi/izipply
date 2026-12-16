#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/app" "$work/bin"

cat > "$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "${*//$'\n'/ }" >>"$DOCKER_LOG"
if [[ $1 == inspect ]]; then
  case "$*" in
    *"$WEB_ID"*) printf '%s\n' "${WEB_IMAGE:-ghcr.io/slimabbadi/jobfill-web:v1.2.3}" ;;
    *"$WORKER_ID"*) printf '%s\n' "${WORKER_IMAGE:-ghcr.io/slimabbadi/jobfill-worker:v1.2.3}" ;;
    *) exit 1 ;;
  esac
  exit 0
fi
if [[ $1 == exec ]]; then
  if [[ $* == *" printenv PORT"* ]]; then
    printf '%s\n' "${CONTAINER_PORT-3400}"
    exit 0
  fi
  if [[ $* == *" node -e "* ]]; then
    case "${@: -1}" in
      /api/health) printf '%s\n' "${HEALTH_STATUS:-204}" ;;
      /api/notifications) printf '%s\n' "${NOTIFICATIONS_STATUS:-401}" ;;
      /api/sync) printf '%s\n' "${SYNC_STATUS:-401}" ;;
      *) exit 1 ;;
    esac
    exit 0
  fi
  exit 1
fi
if [[ $1 == compose ]]; then
  if [[ $* == *" ps --status running -q web"* ]]; then
    [[ -z ${WEB_ID-} ]] || printf '%s\n' "$WEB_ID"
    exit 0
  fi
  if [[ $* == *" ps --status running -q worker"* ]]; then
    [[ -z ${WORKER_ID-} ]] || printf '%s\n' "$WORKER_ID"
    exit 0
  fi
  if [[ $* == *" exec -T db psql "* ]]; then
    if [[ $* == *"deleted_at IS NULL"* ]]; then
      [[ -z ${JOBS_ERROR-} ]] || { echo "jobs query failed" >&2; exit 1; }
      printf '%s\n' "${JOBS_COUNT:-4}"
    elif [[ $* == *"__drizzle_migrations"* ]]; then
      [[ -z ${MIGRATIONS_ERROR-} ]] || { echo "migrations query failed" >&2; exit 1; }
      printf '%s\n' "${MIGRATIONS_COUNT:-27}"
    else
      echo "unexpected query: $*" >&2
      exit 1
    fi
    exit 0
  fi
fi
echo "unexpected docker command: $*" >&2
exit 1
EOF
chmod +x "$work/bin/docker"

export PATH="$work/bin:$PATH" JOBFILL_APP_DIR="$work/app" DOCKER_LOG="$work/docker.log"
export WEB_ID=abcdef1234567890 WORKER_ID=1234567890abcdef

run_smoke() { # env assignments...
  : >"$DOCKER_LOG"
  env "$@" bash "$root/deploy/pi-smoke.sh" >"$work/log" 2>&1
}

check_failure() { # expected FAIL line regex, env assignments...
  local expected=$1
  shift
  if run_smoke "$@"; then
    echo "smoke check unexpectedly passed with $*" >&2
    exit 1
  fi
  grep -qE "$expected" "$work/log" || { cat "$work/log" >&2; exit 1; }
  if grep -qvE '^(ok|FAIL) ' "$work/log"; then
    echo "smoke check printed a line that is neither ok nor FAIL:" >&2
    cat "$work/log" >&2
    exit 1
  fi
}

# Healthy server: every check passes, versions and both counts are printed, and only read-only
# commands reach docker (no host-port probe, no writes, no restarts).
run_smoke CONTAINER_PORT=4567 || { cat "$work/log" >&2; exit 1; }
[[ $(grep -c '^ok ' "$work/log") == 9 ]]
! grep -q '^FAIL ' "$work/log"
grep -qx 'ok web container abcdef123456' "$work/log"
grep -qx 'ok web version v1.2.3' "$work/log"
grep -qx 'ok worker container 1234567890ab' "$work/log"
grep -qx 'ok worker version v1.2.3' "$work/log"
grep -qx 'ok health 204' "$work/log"
grep -qx 'ok notifications 401' "$work/log"
grep -qx 'ok sync 401' "$work/log"
grep -qx 'ok live jobs 4' "$work/log"
grep -qx 'ok applied migrations 27' "$work/log"
grep -q -- '-f docker-compose.prod.yml ps --status running -q web' "$DOCKER_LOG"
grep -q -- ' 4567 /api/health' "$DOCKER_LOG"
grep -q -- ' 4567 /api/notifications' "$DOCKER_LOG"
grep -q -- ' 4567 /api/sync' "$DOCKER_LOG"
grep -q 'SELECT count(\*) FROM jobs WHERE deleted_at IS NULL' "$DOCKER_LOG"
grep -q 'SELECT count(\*) FROM drizzle.__drizzle_migrations' "$DOCKER_LOG"
! grep -qE 'UPDATE|INSERT|DELETE|DROP|ALTER|CREATE|TRUNCATE| up -d' "$DOCKER_LOG"

# compose.loopback.yml is included in every Compose command when present, as in pi-update.sh.
printf 'services: {}\n' > "$work/app/compose.loopback.yml"
run_smoke || { cat "$work/log" >&2; exit 1; }
grep -q -- '-f docker-compose.prod.yml -f compose.loopback.yml ps --status running -q web' "$DOCKER_LOG"
grep -q -- '-f docker-compose.prod.yml -f compose.loopback.yml exec -T db psql' "$DOCKER_LOG"
rm -f "$work/app/compose.loopback.yml"

check_failure '^FAIL health returned 503, expected 204$' HEALTH_STATUS=503
grep -qx 'ok notifications 401' "$work/log"
grep -qx 'ok live jobs 4' "$work/log"
check_failure '^FAIL notifications returned 200, expected 401$' NOTIFICATIONS_STATUS=200
check_failure '^FAIL sync returned 500, expected 401$' SYNC_STATUS=500
check_failure '^FAIL web container is not running' WEB_ID=
check_failure '^FAIL worker container is not running' WORKER_ID=
grep -qx 'ok health 204' "$work/log"
check_failure '^FAIL web PORT is not set$' CONTAINER_PORT=
grep -qx 'ok live jobs 4' "$work/log"
check_failure '^FAIL live jobs: jobs query failed' JOBS_ERROR=1
grep -qx 'ok applied migrations 27' "$work/log"
check_failure '^FAIL applied migrations: migrations query failed' MIGRATIONS_ERROR=1

echo 'pi-smoke fixture cases passed'
