#!/usr/bin/env bash
# Host-side runner invoked by systemd (izipply-update.path) when the web app writes a release tag
# into the bind-mounted trigger directory. Validates the tag, updates status.json, and delegates the
# actual backup/pull/migrate/rollback flow to deploy/pi-update.sh.
# It runs as the user who owns the app folder. The web container can write to the trigger directory,
# so nothing found there is followed as a link, and nothing but a valid tag is used from it.
set -euo pipefail

APP_DIR=${JOBFILL_APP_DIR:-/opt/jobfill/app}
TRIGGER_DIR=${JOBFILL_UPDATE_TRIGGER_DIR:-/opt/jobfill/update-trigger}
REQUEST_FILE="$TRIGGER_DIR/request"
STATUS_FILE="$TRIGGER_DIR/status.json"

write_status() {
  local state=$1 target=$2 message=${3:-}
  local now tmp
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  # Written outside the shared directory, then moved in: beside it when possible, so the move is one step.
  tmp=$(mktemp "${TRIGGER_DIR%/*}/.update-status.XXXXXX" 2>/dev/null || mktemp)
  python3 - "$state" "$target" "$now" "$message" >"$tmp" <<'PY'
import json, sys
state, target, now, message = sys.argv[1:5]
payload = {"state": state, "target": target}
if state == "running":
    payload["startedAt"] = now
else:
    payload["finishedAt"] = now
if message:
    payload["message"] = message[:280]
print(json.dumps(payload))
PY
  chmod 0644 "$tmp"
  # A folder in its place can't be replaced by a move. The status is only for display, so it never stops an update.
  if [[ -d $STATUS_FILE && ! -L $STATUS_FILE ]]; then rm -rf -- "$STATUS_FILE" || true; fi
  if ! mv -fT -- "$tmp" "$STATUS_FILE"; then
    rm -f -- "$tmp"
    echo "$(date -Is) Could not write the update status" >&2
  fi
}

if [[ ! -e $REQUEST_FILE && ! -L $REQUEST_FILE ]]; then
  exit 0
fi

TAG=
if [[ -f $REQUEST_FILE && ! -L $REQUEST_FILE ]]; then
  TAG=$(timeout 5 head -c 64 -- "$REQUEST_FILE" | tr -d '[:space:]\0')
fi
rm -rf -- "$REQUEST_FILE"

if [[ ! $TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "$(date -Is) Refusing an update request without a valid release tag" >&2
  exit 1
fi

write_status running "$TAG" "Updating to $TAG…"

LOG_FILE=$(mktemp)
trap 'rm -f -- "$LOG_FILE"' EXIT

if bash "$APP_DIR/deploy/pi-update.sh" "$TAG" >"$LOG_FILE" 2>&1; then
  cat "$LOG_FILE"
  write_status done "$TAG" "Updated to $TAG."
else
  cat "$LOG_FILE" >&2
  LAST_ERR=$(tail -n 3 "$LOG_FILE" | tr '\n' ' ' | sed 's/[[:space:]]\+/ /g')
  write_status failed "$TAG" "${LAST_ERR:-Update failed. Previous version restored.}"
  exit 1
fi
