#!/usr/bin/env bash
# Deploys this checkout to Vercel and keeps it live only if its check passes.
# Usage: deploy/vercel-release.sh <demo|site>, from a clean checkout after `pnpm install`.
# Needs the Vercel CLI, VERCEL_ORG_ID and VERCEL_PROJECT_ID, plus VERCEL_TOKEN or a CLI login.
#
# The new deployment is uploaded without touching the domain, then promoted, then checked on the live
# address. A failed check promotes the previous deployment again. Generated Vercel addresses need a Vercel
# login, so the check cannot run before the switch.
set -euo pipefail
cd "$(dirname "$0")/.."

target=${1:-}
case "$target" in
  demo) domain=demo.izipply.com; build_env=('JOBFILL_DEMO="1"') ;;
  site) domain=izipply.com; build_env=('SITE_LANDING_ONLY="1"') ;;
  *) echo "Usage: $0 <demo|site>" >&2; exit 2 ;;
esac
# Run the demo check several times in a row: faults that build up with use (like leaked database
# connections) can pass one run and fail the next. Five runs create 70 of the 200 visitor schemas,
# so an immediate rerun of the job still fits.
demo_check_runs=5
: "${VERCEL_ORG_ID:?Set VERCEL_ORG_ID}" "${VERCEL_PROJECT_ID:?Set VERCEL_PROJECT_ID}"
for file in .env.local web/.env.local; do
  if [ -e "$file" ]; then
    echo "Refusing to build: $file would end up in a public deployment." >&2
    exit 1
  fi
done

# Only the commands that talk to Vercel get the token; the build runs without it.
token=${VERCEL_TOKEN:-}
unset VERCEL_TOKEN
vc() {
  if [ -n "$token" ]; then VERCEL_TOKEN=$token vercel "$@"; else vercel "$@"; fi
}
live_url() {
  vc inspect "$domain" --json 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const u=JSON.parse(s).url;if(!u)process.exit(1);console.log(u)})'
}

vc pull --yes --environment production
# Secret variables are pulled as the text [SENSITIVE]. Drop them: the build needs none, and the server
# reads the real values at runtime.
env_file=.vercel/.env.production.local
grep -vE '^(JOBFILL_DEMO|SITE_LANDING_ONLY|SITE_URL)=|\[SENSITIVE\]' "$env_file" > "$env_file.tmp" || [ $? -eq 1 ]
printf '%s\n' "${build_env[@]}" "SITE_URL=\"https://$domain\"" >> "$env_file.tmp"
mv "$env_file.tmp" "$env_file"
vercel build --prod --yes

previous=$(live_url)
new=$(vc deploy --prebuilt --prod --skip-domain --yes | grep -oE '[a-z0-9-]+\.vercel\.app' | head -n 1)
[ -n "$new" ] || { echo 'Vercel returned no deployment address.' >&2; exit 1; }
echo "Live now: $previous. New deployment: $new."

check() {
  if [ "$(live_url)" != "$new" ]; then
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
  local path want got
  while read -r path want; do
    got=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 --retry 2 "https://$domain$path") || got=failed
    echo "$path $got"
    [ "$got" = "$want" ] || { echo "$path answered $got, expected $want." >&2; return 1; }
  done <<'PATHS'
/en 200
/de 200
/en/how-it-works 200
/sitemap.xml 200
/robots.txt 200
/board 404
PATHS
}

if vc promote "$new" --yes --timeout 3m && check; then
  echo "https://$domain serves $new."
  exit 0
fi

echo "The new deployment failed, switching back to $previous." >&2
vc promote "$previous" --yes --timeout 3m
if [ "$(live_url)" = "$previous" ]; then
  echo "https://$domain serves $previous again." >&2
else
  echo "Could not switch back. Check https://$domain now." >&2
fi
exit 1
