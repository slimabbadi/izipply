#!/usr/bin/env bash
# The in-app updater: what the installer sets up, and how the runner treats a directory the web container can write to.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/app/deploy" "$work/backups" "$work/bin" "$work/systemd"
me=$(id -un)

fail() {
  echo "$1" >&2
  exit 1
}

# The installer asks for root once, to write the units. Here it writes them to a temporary folder instead.
cat >"$work/bin/id" <<'EOF'
#!/usr/bin/env bash
if [[ $* == -u ]]; then echo 0; else exec /usr/bin/id "$@"; fi
EOF
cat >"$work/bin/runuser" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CALLS"
shift 3
exec "$@"
EOF
cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
if [[ $1 == info ]]; then exit "${DOCKER_INFO_EXIT:-0}"; fi
printf 'docker %s\n' "$*" >>"$CALLS"
EOF
cat >"$work/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
printf 'systemctl %s\n' "$*" >>"$CALLS"
EOF
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" CALLS="$work/calls"
export JOBFILL_APP_DIR="$work/app" JOBFILL_BACKUP_DIR="$work/backups" JOBFILL_SYSTEMD_DIR="$work/systemd"
export JOBFILL_UPDATE_TRIGGER_DIR="$work/trigger" JOBFILL_CONTAINER_UID
JOBFILL_CONTAINER_UID=$(/usr/bin/id -u)
: >"$CALLS"

# An owner without Docker access is refused before anything is written.
if DOCKER_INFO_EXIT=1 bash "$root/deploy/install-pi-updater.sh" >"$work/log" 2>&1; then fail "installed without Docker access"; fi
grep -q "usermod -aG docker $me" "$work/log"
[[ -z $(ls "$work/systemd") && ! -e $work/trigger ]]

bash "$root/deploy/install-pi-updater.sh" >"$work/log" 2>&1 || { cat "$work/log" >&2; exit 1; }
# Updates run as the app's owner, never as root: git refuses a folder that belongs to someone else.
grep -qx "User=$me" "$work/systemd/izipply-update.service"
grep -qx "Environment=JOBFILL_BACKUP_DIR=$work/backups" "$work/systemd/izipply-update.service"
grep -qx "PathExists=$work/trigger/request" "$work/systemd/izipply-update.path"
[[ $(stat -c %a "$work/trigger") == 2770 ]]
grep -q 'up -d --no-build web' "$CALLS"

# From here on the runner, with a stand-in for the update itself.
cat >"$work/app/deploy/pi-update.sh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$1" >>"$UPDATES"
echo "update output"
exit "${UPDATE_EXIT:-0}"
EOF
export UPDATES="$work/updates"
: >"$UPDATES"
run() { bash "$root/deploy/pi-update-trigger.sh" >"$work/log" 2>&1; }
state() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$work/trigger/status.json"; }

printf 'v1.2.3\n' >"$work/trigger/request"
run || fail "a valid request failed"
[[ $(cat "$UPDATES") == v1.2.3 && $(state) == done && ! -e $work/trigger/request ]]

printf 'v1.2.4\n' >"$work/trigger/request"
if UPDATE_EXIT=1 run; then fail "a failed update exited 0"; fi
[[ $(state) == failed ]]

# A status file that is a link is replaced, and what it points to stays as it was.
printf 'keep\n' >"$work/other"
ln -sf "$work/other" "$work/trigger/status.json"
printf 'v1.2.5\n' >"$work/trigger/request"
run || fail "an update behind a linked status file failed"
[[ $(cat "$work/other") == keep && ! -L $work/trigger/status.json && $(state) == done ]]

# A folder in place of the status file is replaced. One that can't be removed doesn't stop the update or leave files behind.
rm "$work/trigger/status.json"
mkdir -p "$work/trigger/status.json/inner"
printf 'v1.2.6\n' >"$work/trigger/request"
run || fail "an update behind a status folder failed"
[[ -f $work/trigger/status.json && $(state) == done ]]
rm "$work/trigger/status.json"
mkdir -p "$work/trigger/status.json/inner"
touch "$work/trigger/status.json/inner/file"
chmod 500 "$work/trigger/status.json/inner"
printf 'v1.2.7\n' >"$work/trigger/request"
run || fail "a status folder that can't be removed stopped the update"
[[ $(tail -n 1 "$UPDATES") == v1.2.7 && -z $(find "$work" -maxdepth 1 -name '.update-status.*' -print -quit) ]]
chmod 700 "$work/trigger/status.json/inner"
rm -r "$work/trigger/status.json"

# A request that is a link, a folder or no tag is removed, never read or printed, and starts nothing.
: >"$UPDATES"
printf 'v9.9.9\nsecret-value\n' >"$work/other"
ln -s "$work/other" "$work/trigger/request"
if run; then fail "followed a linked request"; fi
[[ ! -L $work/trigger/request && -f $work/other ]]
mkdir "$work/trigger/request"
if run; then fail "accepted a folder as a request"; fi
[[ ! -e $work/trigger/request ]]
printf 'v1.2.3; secret-value\n' >"$work/trigger/request"
if run; then fail "accepted an invalid tag"; fi
if grep -q 'secret-value' "$work/log"; then fail "printed the content of an invalid request"; fi
[[ ! -s $UPDATES ]]
[[ -z $(find "$work" -maxdepth 1 -name '.update-status.*' -print -quit) ]]

run || fail "no request should be a quiet success"
echo "pi-updater-install: ok"
