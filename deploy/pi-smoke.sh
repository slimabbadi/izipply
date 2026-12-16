#!/usr/bin/env bash
# Read-only production smoke check for the owner's server, run on the host after an update or by hand.
# Finds the compose project's running web and worker containers, calls the web app from inside its
# container on the container's PORT (never a host port), and counts live jobs and applied migrations
# through the db container. Prints one ok/FAIL line per check and exits non-zero if any check fails.
set -uo pipefail

app=${JOBFILL_APP_DIR:-/opt/jobfill/app}
compose=(docker compose -f docker-compose.prod.yml)
failures=0

ok() { echo "ok $*"; }
fail() { echo "FAIL $*"; failures=$((failures + 1)); }

cd "$app" || { fail "app directory $app"; exit 1; }
if [[ -f compose.loopback.yml ]]; then compose+=(-f compose.loopback.yml); fi

running_container() { # service
  local ids=() line
  while IFS= read -r line; do
    [[ -n $line ]] && ids+=("$line")
  done < <("${compose[@]}" ps --status running -q "$1" 2>/dev/null)
  if (( ${#ids[@]} == 1 )); then
    printf '%s\n' "${ids[0]}"
    return 0
  fi
  return 1
}

image_tag() { # container
  local image
  image=$(docker inspect -f '{{.Config.Image}}' "$1" 2>/dev/null) || return 1
  [[ -n $image ]] || return 1
  if [[ $image == *@* ]]; then printf '%s\n' "${image##*@}"
  else printf '%s\n' "${image##*:}"
  fi
}

http_status() { # container port path
  docker exec "$1" node -e '
    const [port, path] = process.argv.slice(1);
    fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(10000) })
      .then((response) => { console.log(response.status); }, () => { process.exitCode = 1; });
  ' "$2" "$3" 2>/dev/null
}

check_status() { # name path expected
  local name=$1 path=$2 expected=$3 status
  if ! status=$(http_status "$web" "$port" "$path"); then
    fail "$name request failed"
    return
  fi
  status=${status//[[:space:]]/}
  if [[ $status == "$expected" ]]; then ok "$name $status"
  else fail "$name returned ${status:-no status}, expected $expected"
  fi
}

count() { # label sql
  local label=$1 query=$2 out
  if out=$("${compose[@]}" exec -T db psql -U jobfill -d jobfill -X -q -v ON_ERROR_STOP=1 -A -t -c "$query" 2>&1) \
    && [[ $out =~ ^[0-9]+$ ]]; then
    ok "$label $out"
  else
    fail "$label: $(tr '\n' ' ' <<<"${out:-query failed}")"
  fi
}

if ! web=$(running_container web); then
  fail "web container is not running (expected exactly one)"
  exit 1
fi
ok "web container ${web:0:12}"

if web_tag=$(image_tag "$web"); then ok "web version $web_tag"; else fail "web version: could not read image"; fi

if worker=$(running_container worker); then
  ok "worker container ${worker:0:12}"
  if worker_tag=$(image_tag "$worker"); then ok "worker version $worker_tag"; else fail "worker version: could not read image"; fi
else
  fail "worker container is not running (expected exactly one)"
fi

port=$(docker exec "$web" printenv PORT 2>/dev/null)
if [[ $port =~ ^[1-9][0-9]*$ ]]; then
  check_status health /api/health 204
  check_status notifications /api/notifications 401
  check_status sync /api/sync 401
else
  fail "web PORT is not set"
  port=
fi

count "live jobs" "SELECT count(*) FROM jobs WHERE deleted_at IS NULL"
count "applied migrations" "SELECT count(*) FROM drizzle.__drizzle_migrations"

(( failures == 0 )) || exit 1
