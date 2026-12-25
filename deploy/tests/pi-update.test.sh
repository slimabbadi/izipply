#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/app/deploy" "$work/backups" "$work/bin"
printf 'JOBFILL_TAG=v1\n' > "$work/app/.env"
printf 'previous backup' > "$work/backups/before-v2.dump"
cat > "$work/app/deploy/pi-smoke.sh" <<'EOF'
#!/usr/bin/env bash
if [[ -n ${SMOKE_EXIT-} && ${SMOKE_EXIT} != 0 ]]; then
  echo "smoke output: failed"
  exit "$SMOKE_EXIT"
fi
echo "smoke output: ok"
EOF

cat > "$work/bin/git" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$GIT_CALLS"
if [[ $1 == rev-parse ]]; then echo previous-commit; else exit 1; fi
EOF
cat > "$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
# Records whether the shared backup lock is held while a script talks to docker.
printf '%s\n' "$*" >>"$DOCKER_CALLS"
if flock -n "$JOBFILL_BACKUP_DIR/.backup.lock" true; then echo free; else echo held; fi >>"$LOCK_PROBE"
if [[ $1 == manifest && $2 == inspect ]]; then
  if [[ $3 == *"-${MISSING_IMAGE:-none}:"* ]]; then exit 1; fi
  exit 0
fi
case "$DUMP_CASE" in
  failed) printf 'partial'; exit 1 ;;
  invalid) printf 'not a dump' ;;
  valid) printf 'PGDMP valid archive' ;;
esac
EOF
cat > "$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
printf '{"tag_name":"%s"}\n' "${LATEST_TAG:-v1}"
EOF
cat > "$work/bin/age" <<'EOF'
#!/usr/bin/env bash
while [[ $1 != -o ]]; do shift; done
printf cipher >"$2"
EOF
cat > "$work/bin/rclone" <<'EOF'
#!/usr/bin/env bash
if [[ $1 == lsf ]]; then echo "6;jobfill-$(date -u +%F).dump.age"; fi
EOF
chmod +x "$work/bin/git" "$work/bin/docker" "$work/bin/curl" "$work/bin/age" "$work/bin/rclone"
printf 'recipient' > "$work/recipients"
printf '[r]' > "$work/rclone.conf"
export PATH="$work/bin:$PATH" JOBFILL_APP_DIR="$work/app" JOBFILL_BACKUP_DIR="$work/backups"
export LOCK_PROBE="$work/probe" JOBFILL_LOCK_WAIT_SECONDS=1
export DOCKER_CALLS="$work/docker-calls" GIT_CALLS="$work/git-calls"
export JOBFILL_AGE_RECIPIENTS="$work/recipients" RCLONE_CONFIG="$work/rclone.conf"
: >"$work/probe"
: >"$work/docker-calls"
: >"$work/git-calls"

for DUMP_CASE in failed invalid valid; do
  export DUMP_CASE
  if bash "$root/deploy/pi-update.sh" v2 >"$work/log" 2>&1; then
    echo "unexpected success for $DUMP_CASE" >&2
    exit 1
  fi
  if [[ $DUMP_CASE == valid ]]; then
    [[ $(cat "$work/backups/before-v2.dump") == 'PGDMP valid archive' ]]
    [[ $(stat -c %a "$work/backups/before-v2.dump") == 600 ]]
  else
    [[ $(cat "$work/backups/before-v2.dump") == 'previous backup' ]]
  fi
  [[ -z $(find "$work/backups" -name '.update-dump.*' -print -quit) ]]
done
# pi-update.sh held the shared backup lock every time it ran docker.
[[ -s $work/probe && -z $(grep -v '^held$' "$work/probe") ]]
# No global umask: files git checks out and .env keep the caller's permissions.
[[ $(stat -c %a "$work/app/.env") == 644 ]]

export DUMP_CASE=valid

# A missing release image stops before dumping, checking out, changing .env or starting.
for missing in web worker; do
  printf 'JOBFILL_TAG=v1\nOTHER=keep\n' >"$work/app/.env"
  : >"$work/docker-calls"
  : >"$work/git-calls"
  rc=0
  MISSING_IMAGE="$missing" bash "$root/deploy/pi-update.sh" v3 >"$work/log" 2>&1 || rc=$?
  if [[ $rc != 1 ]]; then
    echo "update with missing $missing image exited $rc, expected 1" >&2
    exit 1
  fi
  grep -q "jobfill-$missing:v3 is missing" "$work/log"
  if grep -q 'pg_dump' "$work/docker-calls"; then
    echo "dumped database with missing $missing image" >&2
    exit 1
  fi
  if grep -qE '(^| )up( |$)' "$work/docker-calls"; then
    echo "started stack with missing $missing image" >&2
    exit 1
  fi
  if grep -q 'checkout' "$work/git-calls"; then
    echo "checked out with missing $missing image" >&2
    exit 1
  fi
  [[ $(cat "$work/app/.env") == $'JOBFILL_TAG=v1\nOTHER=keep' ]]
done
printf 'JOBFILL_TAG=v1\n' >"$work/app/.env"

# Another update holding .update.lock stops with a dated message and exit 0.
: >"$work/docker-calls"
flock "$work/app/.update.lock" sleep 2 & holder=$!
sleep 0.3
if ! bash "$root/deploy/pi-update.sh" v2 >"$work/log" 2>&1; then
  echo "update while .update.lock was held exited non-zero" >&2
  exit 1
fi
grep -qE '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}.*another update is running' "$work/log"
[[ ! -s $work/docker-calls ]]
wait "$holder"

# Already on the target version: speak when given as an argument, stay silent otherwise.
: >"$work/docker-calls"
if ! bash "$root/deploy/pi-update.sh" v1 >"$work/log" 2>&1; then
  echo "already-on-version update exited non-zero" >&2
  exit 1
fi
grep -q 'already on v1' "$work/log"
[[ ! -s $work/docker-calls ]]
if ! LATEST_TAG=v1 bash "$root/deploy/pi-update.sh" >"$work/log" 2>&1; then
  echo "already-on-latest update exited non-zero" >&2
  exit 1
fi
[[ ! -s $work/log ]]
[[ ! -s $work/docker-calls ]]

# Retention. Stubs here let an update succeed or fail at `compose up`.
mkdir -p "$work/retain-bin"
cat > "$work/retain-bin/docker" <<'EOF'
#!/usr/bin/env bash
if [[ $* == *"pg_dump"* ]]; then printf 'PGDMP valid archive'; fi
if [[ $* == *" port web 3400" ]]; then printf '%s\n' "${PUBLISHED-127.0.0.1:3400}"; fi
if [[ $* == *"up -d"* && -n ${UPDATE_FAILS:-} ]]; then exit 1; fi
if [[ $1 == image ]]; then printf '%s\n' "$*" >>"$IMAGE_CALLS"; fi
if [[ $1 == image && $2 == ls ]]; then printf '%s\n' ${IMAGE_TAGS:-}; fi
if [[ $1 == image && $2 == rm && $3 == *":${IMAGE_IN_USE:-none}" ]]; then exit 1; fi
exit 0
EOF
export IMAGE_CALLS="$work/image-calls"
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/retain-bin/git"
chmod +x "$work/retain-bin/docker" "$work/retain-bin/git"
seed_backups() {
  rm -f "$work"/backups/before-* "$work"/backups/xbefore-* "$work"/backups/jobfill-*
  local i
  for i in 1 2 3 4 5 6; do
    printf "old$i" >"$work/backups/before-old$i.dump"
    touch -d "2026-01-0$i" "$work/backups/before-old$i.dump"
  done
  for f in jobfill-2026-01-01.dump before-note.txt xbefore-old0.dump; do
    printf keep >"$work/backups/$f"; touch -d 2020-01-01 "$work/backups/$f"
  done
  : >"$work/outside.dump"
  ln -sf "$work/outside.dump" "$work/backups/before-link.dump"
  touch -h -d 2020-01-01 "$work/backups/before-link.dump"
}
retain_run() { # args: tag; env passed through
  printf 'JOBFILL_TAG=v1\n' >"$work/app/.env"
  PATH="$work/retain-bin:$PATH" JOBFILL_KEEP_BEFORE_DUMPS=${KEEP:-3} bash "$root/deploy/pi-update.sh" "$1" >"$work/log" 2>&1
}
old_left() { (cd "$work/backups" && { ls before-old*.dump 2>/dev/null || true; } | tr "\n" " "); }

# A failed update prunes nothing, and keeps its own dump.
seed_backups
if UPDATE_FAILS=1 retain_run v9; then echo "failed update succeeded" >&2; exit 1; fi
[[ $(old_left | wc -w) == 6 && -e $work/backups/before-v9.dump ]]
# A healthy update keeps the newest 3 (v9, old6, old5) and touches nothing else.
seed_backups
retain_run v9 || { cat "$work/log" >&2; exit 1; }
[[ $(old_left) == 'before-old5.dump before-old6.dump ' ]]
[[ -e $work/backups/before-v9.dump && -e $work/backups/jobfill-2026-01-01.dump \
  && -e $work/backups/before-note.txt && -e $work/backups/xbefore-old0.dump \
  && -L $work/backups/before-link.dump && -e $work/outside.dump ]]
# The smallest setting (1) still keeps the update's own dump and removes every older one.
seed_backups
KEEP=1 retain_run v9 || { cat "$work/log" >&2; exit 1; }
[[ -e $work/backups/before-v9.dump && $(old_left | wc -w) == 0 ]]
# Idempotent: repeating the same update removes nothing more.
seed_backups; retain_run v9
snapshot=$(cd "$work/backups" && ls -l --time-style=+ | md5sum)
retain_run v9
[[ $(cd "$work/backups" && ls -l --time-style=+ | md5sum) == "$snapshot" ]]
# A bad setting is refused before anything is dumped or deleted.
seed_backups; rm -f "$work/backups/before-v10.dump"
if KEEP=0 retain_run v10; then echo "accepted 0" >&2; exit 1; fi
grep -q JOBFILL_KEEP_BEFORE_DUMPS "$work/log"
[[ ! -e $work/backups/before-v10.dump && $(old_left | wc -w) == 6 ]]
seed_backups; rm -f "$work/backups/before-v9.dump" "$work/backups/before-v10.dump"

# Old release images go after a healthy update: the newest 3, the new and the previous version (v1)
# stay, and so do tags that aren't releases.
images_removed() { sed -n 's/^image rm //p' "$IMAGE_CALLS"; }
export IMAGE_TAGS='v9 v8 v7 local v6 v5 v1 <none>'
: >"$IMAGE_CALLS"
retain_run v9 || { cat "$work/log" >&2; exit 1; }
[[ $(images_removed) == "$(printf 'ghcr.io/slimabbadi/jobfill-%s\n' web:v6 web:v5 worker:v6 worker:v5)" ]]
# Going back to an old release keeps that release, although newer ones exist.
: >"$IMAGE_CALLS"
retain_run v5 || { cat "$work/log" >&2; exit 1; }
[[ $(images_removed) == "$(printf 'ghcr.io/slimabbadi/jobfill-%s\n' web:v6 worker:v6)" ]]
# An image docker refuses to remove is a warning, and the rest are still removed.
: >"$IMAGE_CALLS"
IMAGE_IN_USE=v6 retain_run v9 || { cat "$work/log" >&2; exit 1; }
grep -q 'could not prune old release images' "$work/log"
grep -q 'jobfill-worker:v5' <<<"$(images_removed)"
# A failed update removes no images.
: >"$IMAGE_CALLS"
if UPDATE_FAILS=1 retain_run v9; then echo "failed update succeeded" >&2; exit 1; fi
[[ -z $(images_removed) ]]
unset IMAGE_TAGS

# Either script gives up, without touching docker, while the other's lock is held.
for script in backup.sh pi-update.sh; do
  : >"$work/probe"
  flock "$work/backups/.backup.lock" sleep 2 & holder=$!
  sleep 0.3
  if bash "$root/deploy/$script" v2 >"$work/log" 2>&1; then
    echo "$script ran while the lock was held" >&2
    exit 1
  fi
  grep -qE 'still holds|still running' "$work/log"
  [[ ! -s $work/probe ]] || { echo "$script used docker without the lock" >&2; exit 1; }
  wait "$holder"
done

# A full backup.sh run holds the same lock while it dumps.
: >"$work/probe"
bash "$root/deploy/backup.sh" >"$work/log" 2>&1 || { cat "$work/log" >&2; exit 1; }
grep -q 'backup finished' "$work/log"
[[ $(cat "$work/probe") == held ]]

# pi-update.sh waits for a running backup, then proceeds once the lock frees.
: >"$work/probe"
flock "$work/backups/.backup.lock" sleep 1 & holder=$!
sleep 0.3
JOBFILL_LOCK_WAIT_SECONDS=10 bash "$root/deploy/pi-update.sh" v2 >"$work/log" 2>&1 || true
wait "$holder"
[[ -s $work/probe && -z $(grep -v '^held$' "$work/probe") ]]

# Caddy and Tailscale installs keep compose.loopback.yml in the app folder. Every compose command,
# including rollback, must include it when present, and must omit it otherwise.
mkdir -p "$work/loop-app" "$work/loop-backups" "$work/loop-bin"
cat > "$work/loop-bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$DOCKER_LOG"
if [[ $* == *"pg_dump"* ]]; then printf 'PGDMP valid archive'; fi
if [[ $* == *" port web 3400" ]]; then printf '%s\n' "${PUBLISHED-127.0.0.1:3400}"; fi
if [[ $* == *"up -d"* && -n ${UPDATE_FAILS:-} ]]; then
  if [[ -n ${FAIL_ONCE:-} && ! -e $FAIL_ONCE ]]; then : >"$FAIL_ONCE"; exit 1; fi
  if [[ -z ${FAIL_ONCE:-} ]]; then exit 1; fi
fi
exit 0
EOF
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/loop-bin/git"
cat > "$work/loop-bin/curl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
exit "${CURL_STATUS:-0}"
EOF
chmod +x "$work/loop-bin/docker" "$work/loop-bin/git" "$work/loop-bin/curl"
loop_run() {
  printf 'JOBFILL_TAG=v1\n' >"$work/loop-app/.env"
  : >"$work/docker.log"
  : >"$work/curl.log"
  PATH="$work/loop-bin:$PATH" JOBFILL_APP_DIR="$work/loop-app" JOBFILL_BACKUP_DIR="$work/loop-backups" \
    DOCKER_LOG="$work/docker.log" CURL_LOG="$work/curl.log" \
    UPDATE_FAILS="${UPDATE_FAILS:-}" FAIL_ONCE="${FAIL_ONCE:-}" CURL_STATUS="${CURL_STATUS:-0}" \
    bash "$root/deploy/pi-update.sh" "$1" >"$work/log" 2>&1
}
compose_lines() { grep '^compose ' "$work/docker.log" || true; }

# Without the file every compose command stays as before, and no host port is probed.
rm -f "$work/loop-app/compose.loopback.yml"
UPDATE_FAILS= FAIL_ONCE= CURL_STATUS=0 loop_run v2 || { cat "$work/log" >&2; exit 1; }
[[ -z $(compose_lines | grep 'compose.loopback.yml' || true) ]]
grep -qx -- 'compose -f docker-compose.prod.yml pull -q' "$work/docker.log"
grep -qx -- 'compose -f docker-compose.prod.yml up -d --no-build --wait --wait-timeout 300' "$work/docker.log"
[[ ! -s $work/curl.log ]]

# With the file, pg_dump, pull and update all include it, and the published web port is checked.
printf 'services:\n  web:\n    ports:\n      - "127.0.0.1:3400:3400"\n' > "$work/loop-app/compose.loopback.yml"
UPDATE_FAILS= FAIL_ONCE= CURL_STATUS=0 loop_run v2 || { cat "$work/log" >&2; exit 1; }
[[ $(compose_lines | wc -l) -ge 3 ]]
[[ -z $(compose_lines | grep -v -- '-f docker-compose.prod.yml -f compose.loopback.yml' || true) ]]
grep -qx -- 'compose -f docker-compose.prod.yml -f compose.loopback.yml pull -q' "$work/docker.log"
grep -qx -- 'compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait --wait-timeout 300' "$work/docker.log"
[[ $(cat "$work/curl.log") == *'http://127.0.0.1:3400/api/health'* ]]

# A failed update rolls back with the same override, so the previous version stays published.
rm -f "$work/loop-app/before-v2.dump" "$work/up-failed"
if UPDATE_FAILS=1 FAIL_ONCE="$work/up-failed" CURL_STATUS=0 loop_run v2; then
  echo "failed loopback update succeeded" >&2
  exit 1
fi
[[ -z $(compose_lines | grep -v -- '-f docker-compose.prod.yml -f compose.loopback.yml' || true) ]]
grep -qx -- 'compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait --wait-timeout 300' "$work/docker.log"
grep -qx -- 'compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait' "$work/docker.log"

# An update whose published port does not answer is rolled back too.
rm -f "$work/loop-app/before-v2.dump"
if UPDATE_FAILS= CURL_STATUS=1 FAIL_ONCE= loop_run v2; then
  echo "update with unreachable loopback port succeeded" >&2
  exit 1
fi
grep -q 'http://127.0.0.1:3400/api/health' "$work/curl.log"
grep -qx -- 'compose -f docker-compose.prod.yml -f compose.loopback.yml up -d --no-build --wait' "$work/docker.log"

# The probe follows the host port the file publishes, and a port that isn't published counts as a failure.
PUBLISHED=127.0.0.1:8080 UPDATE_FAILS= FAIL_ONCE= CURL_STATUS=0 loop_run v2 || { cat "$work/log" >&2; exit 1; }
[[ $(cat "$work/curl.log") == *'http://127.0.0.1:8080/api/health'* ]]
if PUBLISHED= UPDATE_FAILS= FAIL_ONCE= CURL_STATUS=0 loop_run v2; then
  echo "update with an unpublished port succeeded" >&2
  exit 1
fi

# A healthy update runs the smoke check and logs its output. A failing smoke check is logged but
# does not roll back the healthy update, and a failed update never runs it.
printf 'JOBFILL_TAG=v1\n' >"$work/app/.env"
if ! PATH="$work/retain-bin:$PATH" JOBFILL_KEEP_BEFORE_DUMPS=3 SMOKE_EXIT=1 \
    bash "$root/deploy/pi-update.sh" v9 >"$work/log" 2>&1; then
  echo "a failing smoke check rolled back a healthy update" >&2
  cat "$work/log" >&2
  exit 1
fi
grep -q 'smoke output: failed' "$work/log"
grep -q 'production smoke check failed' "$work/log"
printf 'JOBFILL_TAG=v1\n' >"$work/app/.env"
if PATH="$work/retain-bin:$PATH" JOBFILL_KEEP_BEFORE_DUMPS=3 SMOKE_EXIT=1 UPDATE_FAILS=1 \
  bash "$root/deploy/pi-update.sh" v9 >"$work/log" 2>&1; then
  echo "failed update unexpectedly succeeded" >&2
  exit 1
fi
! grep -q 'smoke output' "$work/log"

# Retrying after an update that did not end healthy. This server has state: starting a version
# migrates the database, a checkout moves HEAD, and pg_dump writes what the database holds.
srv="$work/server"
mkdir -p "$work/server-bin"
cat > "$work/server-bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$SRV/docker.log"
tag=$(sed -n 's/^JOBFILL_TAG=//p' "$SRV/app/.env")
case "$*" in
  *pg_dump*) printf 'PGDMP %s' "$(cat "$SRV/db")" ;;
  *' pull '*)
    if [[ ${KILL_AT:-} == pull ]]; then kill -9 "$PPID"; exit 1; fi
    if [[ -n ${PULL_FAILS:-} ]]; then exit 1; fi ;;
  *' up -d '*)
    if [[ $tag != v1 ]]; then echo "schema $tag" >"$SRV/db"; fi
    if [[ ${KILL_AT:-} == up ]]; then kill -9 "$PPID"; exit 1; fi
    if [[ " ${BAD:-} " == *" $tag "* ]]; then exit 1; fi
    echo "$tag" >"$SRV/running" ;;
esac
exit 0
EOF
cat > "$work/server-bin/git" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  rev-parse) cat "$SRV/head" ;;
  checkout)
    if [[ $3 == "${CHECKOUT_FAILS:-none}" ]]; then exit 1; fi
    echo "$3" >"$SRV/head" ;;
esac
EOF
chmod +x "$work/server-bin/docker" "$work/server-bin/git"
new_server() {
  rm -rf "$srv"; mkdir -p "$srv/app/deploy" "$srv/backups"
  cp "$work/app/deploy/pi-smoke.sh" "$srv/app/deploy/"
  echo 'JOBFILL_TAG=v1' >"$srv/app/.env"
  echo 'schema v1' >"$srv/db"; echo commit-v1 >"$srv/head"; echo v1 >"$srv/running"
}
server_run() { # args: tag, or none for a cron run that finds release $LATEST_TAG
  : >"$srv/docker.log"
  rc=0
  # The subshell keeps bash's "Killed" notice out of the test output.
  (PATH="$work/server-bin:$PATH" SRV="$srv" JOBFILL_APP_DIR="$srv/app" JOBFILL_BACKUP_DIR="$srv/backups" \
    bash "$root/deploy/pi-update.sh" "$@" >"$srv/log" 2>&1; exit $?) 2>/dev/null || rc=$?
}
server_is() { # args: tag, HEAD
  [[ $(cat "$srv/running") == "$1" && $(cat "$srv/app/.env") == "JOBFILL_TAG=$1" && $(cat "$srv/head") == "$2" ]]
}
dumps() { (cd "$srv/backups" && ls before-*.dump); }

# A release that fails after migrating is rolled back, and the next cron run leaves the server and
# the dump from before the migration alone.
new_server
LATEST_TAG=v2 BAD=v2 server_run
[[ $rc == 1 && $(cat "$srv/db") == 'schema v2' ]]
server_is v1 commit-v1
grep -q "restore $srv/backups/before-v2.dump" "$srv/log"
LATEST_TAG=v2 BAD=v2 server_run
[[ $rc == 1 && ! -s $srv/docker.log ]]
grep -q 'v2 failed before; not retrying it' "$srv/log"
[[ $(cat "$srv/backups/before-v2.dump") == 'PGDMP schema v1' ]]

# Passing the tag retries it. The new dump gets its own name, and both dumps are named on failure.
BAD=v2 server_run v2
[[ $rc == 1 && $(dumps | wc -l) == 2 ]]
[[ $(cat "$srv/backups/before-v2.dump") == 'PGDMP schema v1' ]]
grep -q "restore $srv/backups/before-v2.dump" "$srv/log"
grep -q "use $srv/backups/before-v2-[0-9T]*.dump instead" "$srv/log"

# A newer release is installed without being asked for. If it fails too, the restore point is still
# the dump from before the first failure, because the database never went back.
LATEST_TAG=v3 BAD='v2 v3' server_run
[[ $rc == 1 && $(cat "$srv/backups/before-v3.dump") == 'PGDMP schema v2' ]]
grep -q "restore $srv/backups/before-v2.dump" "$srv/log"
LATEST_TAG=v4 server_run
[[ $rc == 0 ]]
server_is v4 refs/tags/v4
# Once healthy, the earlier failure is forgotten: going back to v2 works and starts a new record.
server_run v2
[[ $rc == 0 && ! -e $srv/backups/.update-state ]]
server_is v2 refs/tags/v2

# An update cut off at any point is finished by the next cron run, although .env may already name
# the new version, and the first dump stays as it was.
for cut in pull up; do
  new_server
  LATEST_TAG=v2 KILL_AT=$cut server_run
  [[ $rc == 137 && $(cat "$srv/app/.env") == JOBFILL_TAG=v2 && $(cat "$srv/running") == v1 ]]
  LATEST_TAG=v2 server_run
  [[ $rc == 0 && $(cat "$srv/backups/before-v2.dump") == 'PGDMP schema v1' ]]
  server_is v2 refs/tags/v2
  LATEST_TAG=v2 server_run
  [[ $rc == 0 && ! -s $srv/log && ! -s $srv/docker.log ]]

  # If finishing it fails, the server goes back to the version from before the cut, not to v2.
  new_server
  LATEST_TAG=v2 KILL_AT=$cut server_run
  LATEST_TAG=v2 BAD=v2 server_run
  [[ $rc == 1 && $(cat "$srv/backups/before-v2.dump") == 'PGDMP schema v1' ]]
  server_is v1 commit-v1
done

# A download or checkout that fails before the new version starts is not the release's fault: the
# next cron run tries again, and its fresh dump takes the place of the unused one.
new_server
LATEST_TAG=v2 PULL_FAILS=1 server_run
[[ $rc == 1 && ! -e $srv/backups/.update-state ]]
server_is v1 commit-v1
echo 'schema v1, more jobs' >"$srv/db"
LATEST_TAG=v2 CHECKOUT_FAILS=refs/tags/v2 server_run
[[ $rc == 1 && $(dumps) == before-v2.dump && $(cat "$srv/backups/before-v2.dump") == 'PGDMP schema v1, more jobs' ]]
server_is v1 commit-v1
LATEST_TAG=v2 server_run
[[ $rc == 0 ]]
server_is v2 refs/tags/v2
# But it does not clear an earlier failure, or cron would start the bad release again.
new_server
LATEST_TAG=v2 BAD=v2 server_run
PULL_FAILS=1 server_run v2
LATEST_TAG=v2 server_run
[[ $rc == 1 && ! -s $srv/docker.log ]]

# Nor does an earlier failure hide that going back was incomplete: the next run still knows which
# commit the running version came from.
new_server
LATEST_TAG=v2 BAD=v2 server_run
LATEST_TAG=v3 PULL_FAILS=1 CHECKOUT_FAILS=commit-v1 server_run
[[ $rc == 1 && $(cat "$srv/head") == refs/tags/v3 ]]
LATEST_TAG=v3 BAD=v3 server_run
[[ $rc == 1 ]]
server_is v1 commit-v1
grep -q "restore $srv/backups/before-v2.dump" "$srv/log"

# When going back fails as well, cron does not keep restarting the server, and says so.
new_server
LATEST_TAG=v2 BAD='v1 v2' server_run
[[ $rc == 1 && $(cat "$srv/app/.env") == JOBFILL_TAG=v1 ]]
grep -q 'ERROR: going back to v1 failed too' "$srv/log"
LATEST_TAG=v2 server_run
[[ $rc == 1 && ! -s $srv/docker.log ]]

# A damaged record stops the update with a message.
new_server
echo started >"$srv/backups/.update-state"
LATEST_TAG=v2 server_run
[[ $rc == 1 && ! -s $srv/docker.log ]]
grep -q 'cannot read' "$srv/log"

echo 'pi-update backup fixture cases passed'
