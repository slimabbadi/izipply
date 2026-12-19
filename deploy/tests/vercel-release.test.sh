#!/usr/bin/env bash
# Runs deploy/vercel-release.sh against a fake Vercel CLI, fake checks and a fake site-watch.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
interrupt_pid=
trap '[ -z "$interrupt_pid" ] || kill -KILL -- -"$interrupt_pid" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir -p "$work/bin"

cat > "$work/bin/vercel" <<'FAKE'
#!/usr/bin/env bash
printf '%s token=%s\n' "$*" "${VERCEL_TOKEN:-none}" >> "$LOG"
case $1 in
  pull)
    mkdir -p .vercel
    printf '%s\n' 'JOBFILL_DEMO="[SENSITIVE]"' 'JOBFILL_DEMO_SECRET="[SENSITIVE]"' 'SITE_URL="https://old"' 'KEPT="yes"' \
      > .vercel/.env.production.local ;;
  build) cp .vercel/.env.production.local "$BUILD_ENV"; exit "${BUILD_RC:-0}" ;;
  inspect)
    if [ -n "${INSPECT_FAILS:-}" ]; then exit "${INSPECT_RC:-1}"; fi
    printf '{"url":"%s"}\n' "$(cat "$LIVE")" ;;
  deploy)
    [ -z "${DEPLOY_RC:-}" ] || exit "$DEPLOY_RC"
    echo 'https://new-1.vercel.app' ;;
  promote)
    if [ "$2" = "${PROMOTE_FAILS:-}" ]; then exit "${PROMOTE_RC:-1}"; fi
    printf %s "$2" > "$LIVE" ;;
esac
FAKE
cat > "$work/bin/timeout" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$TIMEOUT_LOG"
shift
exec "$@"
FAKE
cat > "$work/fake-site-watch.mjs" <<'FAKE'
import { appendFileSync, writeFileSync } from 'node:fs'
appendFileSync(process.env.SITE_WATCH_LOG, `${process.argv.slice(2).join(' ')}\n`)
if (process.env.SITE_WATCH_MANUAL) writeFileSync(process.env.LIVE, process.env.SITE_WATCH_MANUAL)
const rc = Number(process.env.SITE_WATCH_RC ?? 0)
if (rc !== 0) {
  console.error('FAIL https://izipply.com/en — homepage is missing the demo call to action (failing on first check)')
}
process.exit(rc)
FAKE
cat > "$work/fake-demo-smoke.mjs" <<'FAKE'
import { readFileSync, writeFileSync } from 'node:fs'
const file = process.env.SMOKE_CALLS
const calls = Number(readFileSync(file, 'utf8') || 0) + 1
writeFileSync(file, String(calls))
if (process.env.SMOKE_MARKER) writeFileSync(process.env.SMOKE_MARKER, String(process.pid))
if (process.env.SMOKE_MANUAL) writeFileSync(process.env.LIVE, process.env.SMOKE_MANUAL)
if (process.env.SMOKE_SLEEP_MS) await new Promise((resolve) => setTimeout(resolve, Number(process.env.SMOKE_SLEEP_MS)))
const failOn = Number(process.env.SMOKE_FAIL_ON ?? 0)
process.exit(calls === failOn ? 1 : Number(process.env.SMOKE_RC ?? 0))
FAKE
chmod +x "$work/bin/"*

# prepare <target>: a fresh checkout with old-1 live and empty logs.
prepare() {
  local target=$1
  rm -rf "$work/app" "$work/runner-temp"
  mkdir -p "$work/app/deploy" "$work/app/scripts" "$work/app/web" "$work/runner-temp"
  cp "$root/deploy/vercel-release.sh" "$work/app/deploy/"
  cp "$work/fake-demo-smoke.mjs" "$work/app/scripts/demo-smoke.mjs"
  cp "$work/fake-site-watch.mjs" "$work/app/scripts/site-watch.mjs"
  if [ -n "${LOCAL_ENV:-}" ]; then touch "$work/app/$LOCAL_ENV"; fi
  : > "$work/log"; : > "$work/build-env"; : > "$work/site-watch-log"; : > "$work/timeout-log"
  printf 0 > "$work/smoke-calls"; printf old-1.vercel.app > "$work/live"
  rm -f "$work/smoke-marker"
}

# run <expected exit code> <target> [VAR=value...]: a fresh checkout with old-1 live.
run() {
  local want=$1 target=$2 got=0
  shift 2
  prepare "$target"
  env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" \
    SMOKE_CALLS="$work/smoke-calls" SITE_WATCH_LOG="$work/site-watch-log" TIMEOUT_LOG="$work/timeout-log" \
    RUNNER_TEMP="$work/runner-temp" \
    VERCEL_ORG_ID=org VERCEL_PROJECT_ID=project VERCEL_TOKEN=dummy-token-never-in-argv "$@" \
    bash "$work/app/deploy/vercel-release.sh" "$target" > "$work/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || { echo "FAIL: $target $* exited $got, expected $want"; cat "$work/out"; exit 1; }
  token_never_in_argv
}
recover_run() {
  local want=$1 target=$2 got=0
  shift 2
  env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" \
    SMOKE_CALLS="$work/smoke-calls" SITE_WATCH_LOG="$work/site-watch-log" TIMEOUT_LOG="$work/timeout-log" \
    RUNNER_TEMP="$work/runner-temp" \
    VERCEL_TOKEN=dummy-token-never-in-argv "$@" \
    bash "$work/app/deploy/vercel-release.sh" --recover "$target" > "$work/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || { echo "FAIL: recover $target $* exited $got, expected $want"; cat "$work/out"; exit 1; }
  token_never_in_argv
}
prepare_run() {
  local want=$1 target=$2 got=0
  shift 2
  prepare "$target"
  env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" \
    SMOKE_CALLS="$work/smoke-calls" SITE_WATCH_LOG="$work/site-watch-log" TIMEOUT_LOG="$work/timeout-log" \
    RUNNER_TEMP="$work/runner-temp" \
    VERCEL_ORG_ID=org VERCEL_PROJECT_ID=project VERCEL_TOKEN=dummy-token-never-in-argv "$@" \
    bash "$work/app/deploy/vercel-release.sh" --prepare "$target" > "$work/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || { echo "FAIL: prepare $target $* exited $got, expected $want"; cat "$work/out"; exit 1; }
  token_never_in_argv
}
promote_run() {
  local want=$1 target=$2 got=0
  shift 2
  env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" \
    SMOKE_CALLS="$work/smoke-calls" SITE_WATCH_LOG="$work/site-watch-log" TIMEOUT_LOG="$work/timeout-log" \
    RUNNER_TEMP="$work/runner-temp" \
    VERCEL_ORG_ID=org VERCEL_PROJECT_ID=project VERCEL_TOKEN=dummy-token-never-in-argv "$@" \
    bash "$work/app/deploy/vercel-release.sh" --promote "$target" > "$work/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || { echo "FAIL: promote $target $* exited $got, expected $want"; cat "$work/out"; exit 1; }
  token_never_in_argv
}
start_interrupted() {
  local target=$1
  shift
  prepare "$target"
  setsid env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" \
    SMOKE_CALLS="$work/smoke-calls" SITE_WATCH_LOG="$work/site-watch-log" TIMEOUT_LOG="$work/timeout-log" \
    RUNNER_TEMP="$work/runner-temp" \
    VERCEL_ORG_ID=org VERCEL_PROJECT_ID=project VERCEL_TOKEN=dummy-token-never-in-argv \
    SMOKE_MARKER="$work/smoke-marker" SMOKE_SLEEP_MS=30000 "$@" \
    bash "$work/app/deploy/vercel-release.sh" "$target" > "$work/out" 2>&1 &
  interrupt_pid=$!
  local _
  for _ in $(seq 1 100); do
    if [ -e "$work/smoke-marker" ] && [ -e "$(state_file "$target")" ] \
      && [ "$(cat "$work/live")" = new-1.vercel.app ]; then
      return 0
    fi
    sleep 0.05
  done
  echo 'FAIL: interrupted release did not reach the smoke check' >&2
  cat "$work/out" >&2
  exit 1
}
live() { [ "$(cat "$work/live")" = "$1" ] || { echo "FAIL: live is $(cat "$work/live"), expected $1"; cat "$work/out"; exit 1; }; }
smoke_calls() { [ "$(cat "$work/smoke-calls")" = "$1" ] || { echo "FAIL: demo smoke ran $(cat "$work/smoke-calls") times, expected $1"; cat "$work/out"; exit 1; }; }
site_watch_calls() { [ "$(cat "$work/site-watch-log")" = "$1" ] || { echo "FAIL: site-watch got $(cat "$work/site-watch-log"), expected $1"; cat "$work/out"; exit 1; }; }
state_file() { printf '%s/vercel-release-%s.state' "$work/runner-temp" "$1"; }
no_state() { [ ! -e "$(state_file "$1")" ] || { echo "FAIL: release state for $1 was left behind"; cat "$(state_file "$1")"; exit 1; }; }
never() { if grep -q "$1" "$work/log"; then echo "FAIL: unexpected vercel $1"; cat "$work/log"; exit 1; fi; }
token_never_in_argv() {
  if grep -q 'dummy-token-never-in-argv\|VERCEL_TOKEN=' "$work/timeout-log" \
    || sed 's/ token=.*//' "$work/log" | grep -q 'dummy-token-never-in-argv\|VERCEL_TOKEN='; then
    echo 'FAIL: the Vercel token appeared in argv'; cat "$work/timeout-log" "$work/log"; exit 1
  fi
}

run 0 demo; live new-1.vercel.app; smoke_calls 5; no_state demo
grep -q '^Demo check 5 of 5$' "$work/out"
grep -qx 'JOBFILL_DEMO="1"' "$work/build-env"
grep -qx 'SITE_URL="https://demo.izipply.com"' "$work/build-env"
grep -qx 'KEPT="yes"' "$work/build-env"
if grep -qE 'SENSITIVE|https://old' "$work/build-env"; then echo 'FAIL: stale values reached the build'; exit 1; fi
grep -q '^build .*token=none$' "$work/log"
grep -q '^deploy .*--skip-domain.*token=dummy-token-never-in-argv$' "$work/log"
grep -q '^2m vercel pull ' "$work/timeout-log"
token_never_in_argv
if [ -s "$work/site-watch-log" ]; then echo 'FAIL: demo release ran the site watch'; cat "$work/site-watch-log"; exit 1; fi

run 0 site; live new-1.vercel.app; smoke_calls 0; no_state site
grep -qx 'SITE_LANDING_ONLY="1"' "$work/build-env"
if grep -q JOBFILL_DEMO= "$work/build-env"; then echo 'FAIL: the site was built as the demo'; exit 1; fi
site_watch_calls '--scope site --no-retry'

# A failed check puts the previous deployment back and demo checks stop at the first failure.
run 1 demo SMOKE_RC=1; live old-1.vercel.app; smoke_calls 1; no_state demo
run 1 demo SMOKE_FAIL_ON=1; live old-1.vercel.app; smoke_calls 1
run 1 demo SMOKE_FAIL_ON=3; live old-1.vercel.app; smoke_calls 3
run 1 site SITE_WATCH_RC=1; live old-1.vercel.app; smoke_calls 0
site_watch_calls '--scope site --no-retry'
grep -q 'homepage is missing the demo call to action' "$work/out"
grep -q 'https://izipply.com serves old-1.vercel.app again' "$work/out"
no_state site
run 1 demo PROMOTE_FAILS=new-1.vercel.app; live old-1.vercel.app; no_state demo
never '^promote old-1.vercel.app'
run 7 demo PROMOTE_FAILS=new-1.vercel.app PROMOTE_RC=7; live old-1.vercel.app; no_state demo

# A newer or manual deployment is never overwritten, whether the check failed or passed after it took over.
run 1 site SITE_WATCH_RC=1 SITE_WATCH_MANUAL=manual-2.vercel.app
live manual-2.vercel.app; no_state site; never '^promote old-1.vercel.app'
grep -q 'leaving it unchanged' "$work/out"
run 1 demo SMOKE_MANUAL=manual-2.vercel.app
live manual-2.vercel.app; smoke_calls 5; no_state demo; never '^promote old-1.vercel.app'
grep -q 'stopped serving new-1.vercel.app' "$work/out"

# A failed rollback still exits with the original failure, not the rollback's code.
run 1 demo SMOKE_RC=1 PROMOTE_FAILS=old-1.vercel.app PROMOTE_RC=7
live new-1.vercel.app
[ -f "$(state_file demo)" ]
grep -q 'Could not switch demo.izipply.com back to old-1.vercel.app' "$work/out"

# A failed build or upload never touches the domain.
run 3 demo BUILD_RC=3; live old-1.vercel.app; never '^deploy'; never '^promote'; no_state demo
run 1 demo DEPLOY_RC=1; live old-1.vercel.app; never '^promote'; no_state demo

# A local environment file must never be part of a public build.
LOCAL_ENV=web/.env.local run 1 demo; never '^pull'
run 2 other; never '^pull'

# The workflow splits prepare and promote so it can upload the state before the domain changes.
prepare_run 0 demo
live old-1.vercel.app; smoke_calls 0
[ -f "$(state_file demo)" ]
grep -qx 'target=demo' "$(state_file demo)"
grep -qx 'domain=demo.izipply.com' "$(state_file demo)"
grep -qx 'previous=old-1.vercel.app' "$(state_file demo)"
grep -qx 'candidate=new-1.vercel.app' "$(state_file demo)"
never '^promote'
: > "$work/log"
promote_run 0 demo
live new-1.vercel.app; smoke_calls 5; no_state demo
never '^pull'; never '^build'; never '^deploy'
grep -q '^promote .*new-1.vercel.app.*token=dummy-token-never-in-argv$' "$work/log"

# Promotion from a recorded state rolls back and clears the state when its check fails.
prepare_run 0 site
: > "$work/log"
promote_run 1 site SITE_WATCH_RC=1
live old-1.vercel.app; no_state site
site_watch_calls '--scope site --no-retry'
grep -q '^promote .*new-1.vercel.app.*token=dummy-token-never-in-argv$' "$work/log"
grep -q '^promote .*old-1.vercel.app.*token=dummy-token-never-in-argv$' "$work/log"

# A failed prepare never writes state or touches the domain.
prepare_run 3 demo BUILD_RC=3
live old-1.vercel.app; no_state demo; never '^deploy'; never '^promote'

# Promotion and recovery fail closed on malformed, mismatched or unsafe state.
prepare demo
printf 'target=demo\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\ncandidate=--flag.vercel.app\n' > "$(state_file demo)"
promote_run 1 demo
live old-1.vercel.app; never '^promote'
[ -f "$(state_file demo)" ]
grep -q 'not a complete record' "$work/out"

prepare demo
printf 'target=site\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\ncandidate=new-1.vercel.app\n' > "$(state_file demo)"
recover_run 1 demo
live old-1.vercel.app; never '^promote'
[ -f "$(state_file demo)" ]

prepare demo
printf 'target=demo\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\nprevious=old-2.vercel.app\ncandidate=new-1.vercel.app\n' > "$(state_file demo)"
recover_run 1 demo
live old-1.vercel.app; never '^promote'
[ -f "$(state_file demo)" ]
grep -q 'repeats previous' "$work/out"

prepare demo
printf 'target=demo\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\ncandidate=new-1.vercel.app\nunknown=x\n' > "$(state_file demo)"
promote_run 1 demo
live old-1.vercel.app; never '^promote'
grep -q 'is malformed' "$work/out"

# Cancellation during the demo smoke rolls back the candidate that is live.
start_interrupted demo
live new-1.vercel.app
kill -TERM -- -"$interrupt_pid"
status=0
wait "$interrupt_pid" || status=$?
interrupt_pid=
[ "$status" = 143 ] || { echo "FAIL: interrupted release exited $status, expected 143"; cat "$work/out"; exit 1; }
token_never_in_argv
live old-1.vercel.app; smoke_calls 1; no_state demo
grep -q 'Release interrupted by SIGTERM' "$work/out"
grep -q 'https://demo.izipply.com serves old-1.vercel.app again' "$work/out"

# A hard kill leaves the state file for the workflow's backup --recover step.
start_interrupted demo
live new-1.vercel.app
kill -KILL -- -"$interrupt_pid"
wait "$interrupt_pid" 2>/dev/null || true
interrupt_pid=
live new-1.vercel.app
[ -f "$(state_file demo)" ]
: > "$work/log"
recover_run 0 demo
live old-1.vercel.app; no_state demo
never '^pull'; never '^build'; never '^deploy'
grep -q 'Switching demo.izipply.com back from new-1.vercel.app to old-1.vercel.app' "$work/out"
grep -q 'https://demo.izipply.com serves old-1.vercel.app again' "$work/out"

# Recovery leaves a newer or manual deployment alone, and does nothing when already rolled back.
prepare site
printf 'target=site\ndomain=izipply.com\nprevious=old-1.vercel.app\ncandidate=new-1.vercel.app\n' > "$(state_file site)"
printf manual-2.vercel.app > "$work/live"
recover_run 0 site
live manual-2.vercel.app; no_state site; never '^promote '
grep -q 'leaving it unchanged' "$work/out"

prepare demo
printf 'target=demo\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\ncandidate=new-1.vercel.app\n' > "$(state_file demo)"
recover_run 0 demo
live old-1.vercel.app; no_state demo; never '^promote '
grep -q 'no rollback needed' "$work/out"

# Missing state is a no-op; an unreadable live address never triggers a rollback.
prepare demo
recover_run 0 demo
[ ! -s "$work/log" ]
grep -q 'No interrupted release recorded' "$work/out"

prepare demo
printf 'target=demo\ndomain=demo.izipply.com\nprevious=old-1.vercel.app\ncandidate=new-1.vercel.app\n' > "$(state_file demo)"
printf new-1.vercel.app > "$work/live"
recover_run 1 demo INSPECT_FAILS=1
live new-1.vercel.app; never '^promote '
[ -e "$(state_file demo)" ]
grep -q 'Could not read the live deployment' "$work/out"

echo 'vercel-release tests passed'
