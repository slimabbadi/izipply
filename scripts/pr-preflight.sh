#!/usr/bin/env bash
# Usage: scripts/pr-preflight.sh <body-file>. Runs the CI PR guards locally against a draft PR body.
set -uo pipefail
[ $# -eq 1 ] || { echo "usage: scripts/pr-preflight.sh <body-file>" >&2; exit 2; }
body="$(realpath -- "$1" 2>/dev/null)" || { echo "missing body: $1" >&2; exit 2; }
[ -s "$body" ] || { echo "empty body: $1" >&2; exit 2; }
root="$(git rev-parse --show-toplevel)" || exit 2
cd "$root" || exit 2
export PR_BODY="$(cat "$body")"
rc=0
git diff --name-status origin/master...HEAD -- web/drizzle | node scripts/pr-guards.mjs migration-backfill || rc=1
git diff --name-only origin/master...HEAD | node scripts/pr-guards.mjs guard-changed || rc=1
issues="$(grep -oE '#[0-9]+' "$body" | tr -d '#' | sort -un | while read -r n; do
  gh issue view "$n" --json body 2>/dev/null | jq -c --arg n "$n" '{($n): .body}' || jq -nc --arg n "$n" '{($n): null}'
done | jq -sc 'add // {}')"
GITHUB_REPOSITORY=slimabbadi/izipply ISSUES_JSON="$issues" node scripts/pr-guards.mjs closing-issues || rc=1
echo "preflight rc=$rc"
exit $rc
