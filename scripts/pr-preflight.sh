#!/usr/bin/env bash
# Usage: scripts/pr-preflight.sh <body-file> [base-ref]
set -euo pipefail
[[ $# == 1 || $# == 2 ]] || { echo "usage: scripts/pr-preflight.sh <body-file> [base-ref]" >&2; exit 2; }
body=$(realpath -- "$1") || exit 2
[ -s "$body" ] || { echo "empty body: $1" >&2; exit 2; }
root=$(git rev-parse --show-toplevel)
cd "$root"
PR_BODY=$(cat "$body")
export PR_BODY
target=$(git rev-parse --verify --end-of-options "${2-origin/master}^{commit}")
head=$(git rev-parse --verify HEAD)
base=$(git merge-base "$target" "$head")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git show "$base:PRODUCT.md" > "$tmp/base.md"
git show "$head:PRODUCT.md" > "$tmp/head.md"
git diff --name-only --no-renames "$base" "$head" > "$tmp/files"
rc=0
node scripts/pr-guards.mjs sync-boundary "$tmp/base.md" "$tmp/head.md" < "$tmp/files" || rc=1
git diff --name-status --no-renames "$base" "$head" -- web/drizzle | node scripts/pr-guards.mjs migration-backfill || rc=1
if git cat-file -e "$target:scripts/pr-guards.mjs" 2>/dev/null; then
  git show "$target:scripts/pr-guards.mjs" > "$tmp/base-pr-guards.mjs"
  node "$tmp/base-pr-guards.mjs" guard-changed < "$tmp/files" || rc=1
fi
issues='{}'
for n in $(grep -oiE '(#|/issues/)[0-9]+' "$body" | grep -oE '[1-9][0-9]*$' | sort -un); do
  if gh api "repos/slimabbadi/izipply/issues/$n" > "$tmp/issue.json" 2> "$tmp/error"; then
    issues=$(jq -c --arg n "$n" --slurpfile issue "$tmp/issue.json" '.[$n] = ($issue[0] | if .pull_request then null else (.body // "") end)' <<<"$issues")
  elif grep -qE 'HTTP (404|410)' "$tmp/error"; then
    issues=$(jq -c --arg n "$n" '.[$n] = null' <<<"$issues")
  else
    cat "$tmp/error" >&2
    exit 1
  fi
done
GITHUB_REPOSITORY=slimabbadi/izipply ISSUES_JSON="$issues" node scripts/pr-guards.mjs closing-issues || rc=1
echo "preflight rc=$rc"
exit "$rc"
