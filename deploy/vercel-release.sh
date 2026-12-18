#!/usr/bin/env bash
# Deploys this checkout to Vercel and keeps it live only if its check passes.
# Usage: deploy/vercel-release.sh <demo|site>
#        deploy/vercel-release.sh --prepare <demo|site>
#        deploy/vercel-release.sh --promote <demo|site>
#        deploy/vercel-release.sh --recover <demo|site>
# Needs the Vercel CLI; a release needs VERCEL_ORG_ID and VERCEL_PROJECT_ID, both modes need
# VERCEL_TOKEN or a CLI login.
#
# The new deployment is uploaded without touching the domain, then promoted, then checked on the live
# address. A failed check switches the previous deployment back only when the domain still serves the
# candidate that this run promoted. A newer or manual deployment is left alone. The previous and
# candidate addresses are saved to a state file before promotion so an interrupted or cancelled run
# can be recovered: signals roll back in place, and the release workflow runs a bounded --recover
# step with `if: always()` in the same job. The workflow also splits --prepare and --promote so it can
# upload the non-secret state artifact between them before the domain changes. If the runner is lost
# after promotion, an automatic or manual recovery run restores the recorded previous deployment only
# while the domain still serves that candidate; otherwise use the Vercel dashboard.
#
# Generated Vercel addresses need a Vercel login, so the check cannot run before the switch.
set -Eeuo pipefail
cd "$(dirname "$0")/.."

mode=release
case "${1:-}" in
  --recover|--prepare|--promote)
    mode=${1#--}
    shift
    ;;
esac
target=${1:-}
case "$target" in
  demo) domain=demo.izipply.com; build_env=('JOBFILL_DEMO="1"') ;;
  site) domain=izipply.com; build_env=('SITE_LANDING_ONLY="1"') ;;
  *) echo "Usage: $0 [--prepare|--promote|--recover] <demo|site>" >&2; exit 2 ;;
esac
# Run the demo check several times in a row: faults that build up with use (like leaked database
# connections) can pass one run and fail the next. Five runs create 70 of the 200 visitor schemas,
# so an immediate rerun of the job still fits.
demo_check_runs=5

# Only the commands that talk to Vercel get the token, through the environment and never in argv;
# the build runs without it.
token=${VERCEL_TOKEN:-}
unset VERCEL_TOKEN
have_timeout=0
if command -v timeout >/dev/null 2>&1; then have_timeout=1; fi
vc() {
  local limit=$1
  shift
  if [ "$have_timeout" = 1 ]; then
    if [ -n "$token" ]; then VERCEL_TOKEN="$token" timeout "$limit" vercel "$@"
    else timeout "$limit" vercel "$@"; fi
  elif [ -n "$token" ]; then VERCEL_TOKEN="$token" vercel "$@"
  else vercel "$@"; fi
}
live_url() {
  local out
  out=$(vc 30s inspect "$domain" --json 2>/dev/null) || return 1
  printf '%s' "$out" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const u=JSON.parse(s).url;if(!u)process.exit(1);console.log(u)}catch{process.exit(1)}})'
}
valid_deployment() {
  local value=$1
  [ ${#value} -le 253 ] && [[ "$value" =~ ^[a-z0-9][a-z0-9-]*\.vercel\.app$ ]]
}

state_file=${VERCEL_RELEASE_STATE:-${RUNNER_TEMP:-/tmp}/vercel-release-$target.state}
previous=
candidate=
new=
recovery_attempted=0

clear_state() {
  rm -f -- "$state_file"
}
write_state() {
  local dir tmp
  dir=$(dirname -- "$state_file")
  mkdir -p -- "$dir"
  tmp=$(mktemp "$dir/.vercel-release-state.XXXXXX")
  printf 'target=%s\ndomain=%s\nprevious=%s\ncandidate=%s\n' "$target" "$domain" "$previous" "$candidate" > "$tmp"
  chmod 600 "$tmp"
  mv -- "$tmp" "$state_file"
}
# Reads and strictly validates a recorded release state. Unknown, duplicate or missing keys and
# malformed deployment addresses are rejected before anything can be promoted.
load_state() {
  local line key seen=''
  if [ ! -f "$state_file" ] || [ -L "$state_file" ]; then
    echo "State file $state_file is missing or not a regular file." >&2
    return 1
  fi
  state_target=
  state_domain=
  previous=
  candidate=
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      target=*|domain=*|previous=*|candidate=*) ;;
      *) echo "State file $state_file is malformed." >&2; return 1 ;;
    esac
    key=${line%%=*}
    case " $seen " in
      *" $key "*) echo "State file $state_file repeats $key." >&2; return 1 ;;
    esac
    seen="$seen $key"
    case "$key" in
      target) state_target=${line#*=} ;;
      domain) state_domain=${line#*=} ;;
      previous) previous=${line#*=} ;;
      candidate) candidate=${line#*=} ;;
    esac
  done < "$state_file"
  for key in target domain previous candidate; do
    case " $seen " in
      *" $key "*) ;;
      *) echo "State file $state_file is not a complete record for $target ($domain)." >&2; return 1 ;;
    esac
  done
  if [ "$state_target" != "$target" ] || [ "$state_domain" != "$domain" ] \
    || ! valid_deployment "$previous" || ! valid_deployment "$candidate" \
    || [ "$previous" = "$candidate" ]; then
    echo "State file $state_file is not a complete record for $target ($domain)." >&2
    return 1
  fi
  new=$candidate
}
# Rolls back only the candidate this run promoted. It reads the live deployment first, so a newer or
# manual deployment (or an unreadable answer) is never overwritten with the previous address.
recover_live() {
  if [ "$recovery_attempted" = 1 ]; then return 0; fi
  recovery_attempted=1
  if ! valid_deployment "$previous" || ! valid_deployment "$candidate" || [ "$previous" = "$candidate" ]; then
    echo "Cannot recover $domain without valid previous and candidate deployments." >&2
    return 1
  fi
  local current
  if ! current=$(live_url); then
    echo "Could not read the live deployment for $domain; leaving it unchanged." >&2
    return 1
  fi
  if [ "$current" != "$candidate" ]; then
    if [ "$current" = "$previous" ]; then
      echo "$domain already serves $previous; no rollback needed." >&2
    else
      echo "$domain serves $current instead of the candidate $candidate; leaving it unchanged." >&2
    fi
    clear_state
    return 0
  fi
  echo "Switching $domain back from $candidate to $previous." >&2
  if vc 4m promote "$previous" --yes --timeout 3m; then
    if current=$(live_url) && [ "$current" = "$previous" ]; then
      echo "https://$domain serves $previous again." >&2
      clear_state
      return 0
    fi
    echo "Could not confirm that $domain serves $previous." >&2
    return 1
  fi
  echo "Could not switch $domain back to $previous. Check https://$domain now." >&2
  return 1
}

on_signal() {
  local code=$1 name=$2
  trap - HUP INT TERM
  echo "Release interrupted by SIG$name." >&2
  if [ -e "$state_file" ]; then
    recover_live || true
  fi
  exit "$code"
}
install_signal_traps() {
  trap 'on_signal 129 HUP' HUP
  trap 'on_signal 130 INT' INT
  trap 'on_signal 143 TERM' TERM
}

prepare_release() {
  : "${VERCEL_ORG_ID:?Set VERCEL_ORG_ID}" "${VERCEL_PROJECT_ID:?Set VERCEL_PROJECT_ID}"
  for file in .env.local web/.env.local; do
    if [ -e "$file" ]; then
      echo "Refusing to build: $file would end up in a public deployment." >&2
      exit 1
    fi
  done

  vc 2m pull --yes --environment production
  # Secret variables are pulled as the text [SENSITIVE]. Drop them: the build needs none, and the server
  # reads the real values at runtime.
  env_file=.vercel/.env.production.local
  grep -vE '^(JOBFILL_DEMO|SITE_LANDING_ONLY|SITE_URL)=|\[SENSITIVE\]' "$env_file" > "$env_file.tmp" || [ $? -eq 1 ]
  printf '%s\n' "${build_env[@]}" "SITE_URL=\"https://$domain\"" >> "$env_file.tmp"
  mv "$env_file.tmp" "$env_file"
  vercel build --prod --yes

  previous=$(live_url) || { echo "Could not read the live deployment for $domain." >&2; exit 1; }
  if ! valid_deployment "$previous"; then
    echo "Unexpected live deployment address for $domain." >&2
    exit 1
  fi
  new=$(vc 5m deploy --prebuilt --prod --skip-domain --yes | grep -oE '[a-z0-9-]+\.vercel\.app' | head -n 1)
  if ! valid_deployment "$new"; then
    echo 'Vercel returned no valid deployment address.' >&2
    exit 1
  fi
  candidate=$new
  write_state
  echo "Live now: $previous. New deployment: $new."
}

check_live() {
  local current
  if ! current=$(live_url); then
    echo "Could not read the live deployment for $domain." >&2
    return 1
  fi
  if [ "$current" != "$new" ]; then
    echo "$domain does not serve $new." >&2
    return 1
  fi
  if [ "$target" = demo ]; then
    local run
    for ((run = 1; run <= demo_check_runs; run++)); do
      echo "Demo check $run of $demo_check_runs"
      node scripts/demo-smoke.mjs "https://$domain" || return 1
    done
    return
  fi
  # The same monitor checks release the site, including the homepage demo CTA and legacy redirect.
  node scripts/site-watch.mjs --scope site --no-retry || return 1
}

promote_release() {
  local original_status=1 current
  if vc 4m promote "$new" --yes --timeout 3m; then
    if check_live; then
      current=
      if current=$(live_url) && [ "$current" = "$new" ]; then
        clear_state
        echo "https://$domain serves $new."
        return 0
      fi
      echo "$domain stopped serving $new before the check finished (serves ${current:-unknown})." >&2
    fi
  else
    original_status=$?
  fi

  echo "The new deployment failed; checking whether $domain still serves $candidate." >&2
  recover_live || true
  return "$original_status"
}

case "$mode" in
  recover)
    if [ ! -f "$state_file" ]; then
      echo "No interrupted release recorded for $target."
      exit 0
    fi
    load_state || exit 1
    echo "Checking interrupted release of $target: $previous -> $candidate."
    if recover_live; then exit 0; else exit 1; fi
    ;;
  prepare)
    prepare_release
    ;;
  promote)
    load_state || exit 1
    install_signal_traps
    promote_release
    ;;
  release)
    install_signal_traps
    prepare_release
    promote_release
    ;;
esac
