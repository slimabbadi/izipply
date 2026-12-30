#!/usr/bin/env bash
# Moves this server to the newest GitHub release (or the tag given), using the images CI built.
# Backs up the database first and goes back to the previous version if the new one isn't healthy.
# Run from cron; safe to run often, it does nothing when already up to date. A release that failed
# is tried again only when its tag is passed as an argument; a newer release is still installed.
set -euo pipefail

main() {
  local app=${JOBFILL_APP_DIR:-/opt/jobfill/app}
  local backups=${JOBFILL_BACKUP_DIR:-/opt/jobfill/backups}
  local repo=slimabbadi/izipply
  local keep_before=${JOBFILL_KEEP_BEFORE_DUMPS:-5}
  [[ $keep_before =~ ^[1-9][0-9]*$ ]] || { echo "JOBFILL_KEEP_BEFORE_DUMPS must be a positive integer" >&2; exit 1; }
  cd "$app"
  exec 9>"$app/.update.lock"
  flock -n 9 || {
    echo "$(date -Is) another update is running; not updating"
    exit 0
  }

  local want=${1:-$(curl -fsSL "https://api.github.com/repos/$repo/releases/latest" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])')}
  local current before
  current=$(sed -n 's/^JOBFILL_TAG=//p' .env)
  # The last update that did not end healthy: "started" if it was cut off (power loss, a kill),
  # "failed" if it was rolled back. `restore` is the dump from before the first such attempt.
  local record=$backups/.update-state status='' tried='' from_tag='' from_commit='' restore=''
  if [[ -f $record ]]; then
    { read -r status; read -r tried; read -r from_tag; read -r from_commit; read -r restore; } <"$record" || {
      echo "$(date -Is) cannot read $record; not updating" >&2
      exit 1
    }
  fi
  if [[ $status == started ]]; then
    # .env and the checkout may already name the new version, so trust the record instead.
    echo "$(date -Is) the update to $tried was cut off; continuing from there"
    current=$from_tag
  elif [[ "$want" == "$current" ]]; then
    if [[ -n ${1:-} ]]; then echo "$(date -Is) already on $want; not updating"; fi
    exit 0
  elif [[ $status == failed && $tried == "$want" && -z ${1:-} ]]; then
    echo "$(date -Is) $want failed before; not retrying it. To retry, run: deploy/pi-update.sh $want" >&2
    exit 1
  fi
  echo "$(date -Is) updating ${current:-local build} -> $want"

  local compose=(docker compose -f docker-compose.prod.yml)
  if [[ -f compose.loopback.yml ]]; then compose+=(-f compose.loopback.yml); fi
  if [[ -f compose.updater.yml ]]; then compose+=(-f compose.updater.yml); fi
  if [[ $status == started ]]; then before=$from_commit; else before=$(git rev-parse HEAD); fi

  mkdir -p "$backups" && chmod 700 "$backups"
  # Share backup.sh's lock so a nightly backup never dumps mid-update, and hold it until the end.
  # Order is always update lock (fd 9, non-blocking) then backup lock (fd 8); backup.sh takes only
  # the backup lock, so the two cannot deadlock. Backups are 0600 via mktemp, not a umask, so
  # git checkout and .env keep their normal permissions.
  exec 8>"$backups/.backup.lock"
  flock -w "${JOBFILL_LOCK_WAIT_SECONDS:-1800}" 8 || {
    echo "$(date -Is) a backup is still running; not updating" >&2
    exit 1
  }
  # Check the release images before dumping or changing anything, so a missing image (for
  # example while the Release workflow is still building) leaves the server untouched.
  local image missing=0
  for image in web worker; do
    if ! docker manifest inspect "ghcr.io/slimabbadi/jobfill-$image:$want" >/dev/null; then
      echo "$(date -Is) release image ghcr.io/slimabbadi/jobfill-$image:$want is missing; not updating" >&2
      missing=1
    fi
  done
  ((missing == 0)) || exit 1
  # The EXIT trap runs after main's local variables have gone out of scope.
  dump=$(mktemp "$backups/.update-dump.XXXXXX")
  trap 'rm -f -- "$dump"' EXIT
  "${compose[@]}" exec -T db pg_dump -U jobfill -Fc jobfill >"$dump"
  if [[ $(head -c 5 "$dump") != PGDMP ]]; then
    echo "pg_dump did not produce a custom-format archive" >&2
    exit 1
  fi
  # An unfinished attempt may have migrated the database, so never replace a dump it left.
  local saved=$backups/before-$want.dump
  if [[ -n $status && -e $saved ]]; then saved=$backups/before-$want-$(date +%Y%m%dT%H%M%S).dump; fi
  mv -f -- "$dump" "$saved"
  trap - EXIT
  if [[ ! -e $restore ]]; then restore=$saved; fi

  git fetch -q --tags origin
  sync -- "$saved"
  write_record started "$want" "$current" "$before" "$restore"
  local migrating=''
  if git checkout -q "refs/tags/$want" && set_tag "$want" && "${compose[@]}" pull -q && migrating=1 \
    && "${compose[@]}" up -d --no-build --wait --wait-timeout 300 && published_reachable; then
    rm -f -- "$record"
    echo "$(date -Is) running $want"
    docker image prune -f >/dev/null
    # Each release leaves two tagged images behind, which would otherwise fill the disk.
    prune_release_images 3 "$want" "$current" \
      || echo "$(date -Is) WARNING: could not prune old release images" >&2
    # Only after a healthy update, so a failed one never costs a restore point.
    prune_before_dumps "$backups" "$keep_before" "${saved##*/}" \
      || echo "$(date -Is) WARNING: could not prune old before-*.dump files" >&2
    # A failing smoke check only logs here; the update already passed its health gate, so it is not rolled back.
    JOBFILL_APP_DIR="$PWD" bash deploy/pi-smoke.sh \
      || echo "$(date -Is) WARNING: production smoke check failed" >&2
    return
  fi

  echo "$(date -Is) $want did not come up healthy; going back to ${current:-$before}" >&2
  # Every step runs even if one fails, so the outcome below is always recorded.
  local build=--no-build back=1
  if [[ -z $current ]]; then build=--build; fi
  git checkout -q "$before" || back=0
  set_tag "$current" || back=0
  "${compose[@]}" up -d "$build" --wait || back=0
  if ((back == 0)); then echo "$(date -Is) ERROR: going back to ${current:-$before} failed too; check the server" >&2; fi

  if [[ -n $migrating ]]; then
    write_record failed "$want" "$current" "$before" "$restore"
    echo "If a migration ran, restore $restore (see web/DEPLOY.md)." >&2
    if [[ $restore != "$saved" ]]; then
      echo "If you already restored the database before this attempt, use $saved instead." >&2
    fi
  elif ((back == 1)); then
    # Nothing of the new version ran, for example because a download failed. The next run retries.
    if [[ -n $status ]]; then
      write_record "$status" "$tried" "$from_tag" "$from_commit" "$restore"
    else
      rm -f -- "$record"
    fi
  fi
  exit 1
}

# Replaces the record of an unfinished update in one step, and onto the disk, so that a power cut
# leaves the old or the new one. One value per line. Uses main's `record`.
write_record() {
  printf '%s\n' "$@" >"$record.new" && sync -- "$record.new" && mv -f -- "$record.new" "$record"
}

# `up --wait` only checks the web container's own /api/health. Caddy and Tailscale reach it through
# the host port published by compose.loopback.yml, so probe that too when the override is in use.
# The address comes from Compose, because the file may publish another host port. Uses main's `compose`.
published_reachable() {
  if [[ ! -f compose.loopback.yml ]]; then return 0; fi
  local address
  address=$("${compose[@]}" port web 3400) && [[ -n $address ]] || return 1
  curl -fsS --max-time 10 --retry 3 --retry-connrefused -o /dev/null "http://$address/api/health"
}

# Keeps the newest $2 before-*.dump files in $1 (by mtime), and always $3, this update's rollback
# point. Candidates are only regular files directly in $1 with that name pattern.
prune_before_dumps() {
  local dir=$1 keep=$2 protect=$3 n=0 mtime name
  while IFS=$'\t' read -r -d '' mtime name; do
    n=$((n + 1))
    if ((n > keep)) && [[ $name != "$protect" ]]; then
      rm -f -- "$dir/$name" && echo "$(date -Is) pruned $name"
    fi
  done < <(find "$dir" -maxdepth 1 -type f -name 'before-*.dump' -printf '%T@\t%f\0' | sort -z -r)
}

# Removes old jobfill web and worker release images. Keeps the newest $1 of each (docker lists newest
# first) and always the tags $2 and $3, the new and previous version. Without --force, docker also
# refuses to remove an image a container uses.
prune_release_images() {
  local keep=$1 new=$2 previous=$3 image repo tags tag n failed=0
  for image in web worker; do
    repo=ghcr.io/slimabbadi/jobfill-$image
    tags=$(docker image ls --format '{{.Tag}}' "$repo") || return 1
    n=0
    while IFS= read -r tag; do
      [[ $tag == v* ]] || continue
      n=$((n + 1))
      if ((n > keep)) && [[ $tag != "$new" && $tag != "$previous" ]]; then
        docker image rm "$repo:$tag" >/dev/null && echo "$(date -Is) pruned $repo:$tag" || failed=1
      fi
    done <<<"$tags"
  done
  return "$failed"
}

set_tag() {
  if grep -q '^JOBFILL_TAG=' .env; then sed -i "s/^JOBFILL_TAG=.*/JOBFILL_TAG=$1/" .env; else echo "JOBFILL_TAG=$1" >>.env; fi
}

# Everything runs inside main, so bash has read the whole script before git checkout rewrites it.
main "$@"
