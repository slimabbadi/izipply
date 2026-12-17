#!/usr/bin/env bash
# Runs deploy/vercel-release.sh against a fake Vercel CLI, curl and demo check.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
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
  inspect) printf '{"url":"%s"}\n' "$(cat "$LIVE")" ;;
  deploy) [ -z "${DEPLOY_RC:-}" ] || exit "$DEPLOY_RC"; echo 'https://new-1.vercel.app' ;;
  promote) [ "$2" != "${PROMOTE_FAILS:-}" ] || exit 1; printf %s "$2" > "$LIVE" ;;
esac
FAKE
cat > "$work/bin/curl" <<'FAKE'
#!/usr/bin/env bash
url=${@: -1}
case $url in
  */board) printf %s "${BOARD_STATUS:-404}" ;;
  *) printf 200 ;;
esac
FAKE
chmod +x "$work/bin/"*

# run <expected exit code> <target> [VAR=value...]: a fresh checkout with old-1 live.
run() {
  local want=$1 target=$2 got=0
  shift 2
  rm -rf "$work/app"
  mkdir -p "$work/app/deploy" "$work/app/scripts" "$work/app/web"
  cp "$root/deploy/vercel-release.sh" "$work/app/deploy/"
  cat > "$work/app/scripts/demo-smoke.mjs" <<'FAKE'
import { readFileSync, writeFileSync } from 'node:fs'
const file = process.env.SMOKE_CALLS
const calls = Number(readFileSync(file, 'utf8') || 0) + 1
writeFileSync(file, String(calls))
const failOn = Number(process.env.SMOKE_FAIL_ON ?? 0)
process.exit(calls === failOn ? 1 : Number(process.env.SMOKE_RC ?? 0))
FAKE
  if [ -n "${LOCAL_ENV:-}" ]; then touch "$work/app/$LOCAL_ENV"; fi
  : > "$work/log"; : > "$work/build-env"; printf 0 > "$work/smoke-calls"; printf old-1.vercel.app > "$work/live"
  env PATH="$work/bin:$PATH" LOG="$work/log" LIVE="$work/live" BUILD_ENV="$work/build-env" SMOKE_CALLS="$work/smoke-calls" \
    VERCEL_ORG_ID=org VERCEL_PROJECT_ID=project VERCEL_TOKEN=secret "$@" \
    bash "$work/app/deploy/vercel-release.sh" "$target" > "$work/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || { echo "FAIL: $target $* exited $got, expected $want"; cat "$work/out"; exit 1; }
}
live() { [ "$(cat "$work/live")" = "$1" ] || { echo "FAIL: live is $(cat "$work/live"), expected $1"; cat "$work/out"; exit 1; }; }
smoke_calls() { [ "$(cat "$work/smoke-calls")" = "$1" ] || { echo "FAIL: demo smoke ran $(cat "$work/smoke-calls") times, expected $1"; cat "$work/out"; exit 1; }; }
never() { if grep -q "$1" "$work/log"; then echo "FAIL: unexpected vercel $1"; cat "$work/log"; exit 1; fi; }

run 0 demo; live new-1.vercel.app; smoke_calls 5
grep -q '^Demo check 5 of 5$' "$work/out"
grep -qx 'JOBFILL_DEMO="1"' "$work/build-env"
grep -qx 'SITE_URL="https://demo.izipply.com"' "$work/build-env"
grep -qx 'KEPT="yes"' "$work/build-env"
if grep -qE 'SENSITIVE|https://old' "$work/build-env"; then echo 'FAIL: stale values reached the build'; exit 1; fi
grep -q '^build .*token=none$' "$work/log"
grep -q '^deploy .*--skip-domain.*token=secret$' "$work/log"

run 0 site; live new-1.vercel.app; smoke_calls 0
grep -qx 'SITE_LANDING_ONLY="1"' "$work/build-env"
if grep -q JOBFILL_DEMO= "$work/build-env"; then echo 'FAIL: the site was built as the demo'; exit 1; fi

# A failed check puts the previous deployment back and demo checks stop at the first failure.
run 1 demo SMOKE_RC=1; live old-1.vercel.app; smoke_calls 1
run 1 demo SMOKE_FAIL_ON=1; live old-1.vercel.app; smoke_calls 1
run 1 demo SMOKE_FAIL_ON=3; live old-1.vercel.app; smoke_calls 3
run 1 site BOARD_STATUS=200; live old-1.vercel.app
run 1 demo PROMOTE_FAILS=new-1.vercel.app; live old-1.vercel.app

# A failed build or upload never touches the domain.
run 3 demo BUILD_RC=3; live old-1.vercel.app; never deploy; never promote
run 1 demo DEPLOY_RC=1; live old-1.vercel.app; never promote

# A local environment file must never be part of a public build.
LOCAL_ENV=web/.env.local run 1 demo; never pull
run 2 other; never pull

echo 'vercel-release tests passed'
