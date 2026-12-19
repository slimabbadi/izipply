#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
repo="$work/repo"
mkdir -p "$repo/scripts" "$repo/bin"
cp "$root/scripts/pr-preflight.sh" "$root/scripts/pr-guards.mjs" "$repo/scripts/"
chmod +x "$repo/scripts/pr-preflight.sh"

cat > "$repo/bin/gh" <<'EOS'
#!/usr/bin/env bash
if [[ ${1-} == api && ${2-} == repos/slimabbadi/izipply/issues/1 ]]; then
  printf '%s\n' '{"body":"- [ ] Alpha"}'
  exit 0
fi
echo "unexpected gh call: $*" >&2
exit 1
EOS
chmod +x "$repo/bin/gh"
export PATH="$repo/bin:$PATH"

git init -q "$repo"
git -C "$repo" config user.name t
git -C "$repo" config user.email t@example.invalid
git -C "$repo" config commit.gpgsign false
printf '# Product\n' > "$repo/PRODUCT.md"
printf 'base\n' > "$repo/README.md"
git -C "$repo" add -A
git -C "$repo" commit -qm base
git -C "$repo" update-ref refs/remotes/origin/master HEAD
mkdir -p "$repo/web/drizzle"
printf 'CREATE TABLE "notes" ("id" text PRIMARY KEY);\n' > "$repo/web/drizzle/20261216000000_new_table.sql"
git -C "$repo" add -A
git -C "$repo" commit -qm 'add timestamped migration'

run_preflight() { # cwd, body args...
  local cwd=$1
  shift
  local status=0
  (cd "$cwd" && bash "$repo/scripts/pr-preflight.sh" "$@") >"$work/log" 2>&1 || status=$?
  printf '%s\n' "$status"
}

status=$(run_preflight "$repo")
[[ $status == 2 ]] || { echo "missing argument exited $status, expected 2" >&2; cat "$work/log" >&2; exit 1; }

status=$(run_preflight "$repo" "$work/no-such-body.md")
[[ $status == 2 ]] || { echo "missing body exited $status, expected 2" >&2; cat "$work/log" >&2; exit 1; }

: > "$work/empty.md"
status=$(run_preflight "$repo" "$work/empty.md")
[[ $status == 2 ]] || { echo "empty body exited $status, expected 2" >&2; cat "$work/log" >&2; exit 1; }

cat > "$work/backfill.md" <<'EOT'
New column/table derived from existing data? yes/no — if yes, the migration backfills it and a migration test proves it
EOT
status=$(run_preflight "$repo" "$work/backfill.md")
if [[ $status == 0 ]]; then
  echo "unanswered backfill question passed" >&2
  cat "$work/log" >&2
  exit 1
fi
grep -q 'This PR adds a table or column in web/drizzle/20261216000000_new_table.sql' "$work/log" || { cat "$work/log" >&2; exit 1; }

cat > "$repo/good.md" <<'EOT'
New column/table derived from existing data? no

Closes #1
| Alpha | ✅ | a.ts | a.test.ts |
EOT
# Run from a subdirectory with a relative body path: the script resolves the path before changing directory.
status=$(run_preflight "$repo/web" ../good.md)
[[ $status == 0 ]] || { echo "good body exited $status, expected 0" >&2; cat "$work/log" >&2; exit 1; }
grep -q 'preflight rc=0' "$work/log" || { cat "$work/log" >&2; exit 1; }

# A sync file changed without PRODUCT.md's "What syncs" section: the sync-boundary guard fails.
mkdir -p "$repo/web/lib"
printf 'export {};\n' > "$repo/web/lib/sync-jobs.ts"
git -C "$repo" add -A
git -C "$repo" commit -qm 'change a sync file'
status=$(run_preflight "$repo" "$repo/good.md")
[[ $status != 0 ]] || { echo "sync change without What syncs passed" >&2; cat "$work/log" >&2; exit 1; }
grep -q 'update PRODUCT.md' "$work/log" || { cat "$work/log" >&2; exit 1; }

printf '# P\n\n## What syncs\n\n- **Jobs** - Sync carries them.\n' > "$repo/PRODUCT.md"
git -C "$repo" add -A
git -C "$repo" commit -qm 'describe the sync change'
status=$(run_preflight "$repo" "$repo/good.md")
[[ $status == 0 ]] || { echo "sync change with What syncs exited $status, expected 0" >&2; cat "$work/log" >&2; exit 1; }

[[ $(run_preflight "$repo" "$work/backfill.md" HEAD) == 0 ]]
[[ $(run_preflight "$repo" "$repo/good.md" missing-base) != 0 ]]
printf 'Closes https://github.com/slimabbadi/izipply/issues/1\n' > "$work/url.md"
[[ $(run_preflight "$repo" "$work/url.md" HEAD) != 0 ]]
grep -q Alpha "$work/log"
printf 'Refs #2\n' > "$work/network.md"
[[ $(run_preflight "$repo" "$work/network.md" HEAD) != 0 ]]
grep -q 'unexpected gh call' "$work/log"

git -C "$repo" branch parent
git -C "$repo" mv web/lib/{sync-jobs,renamed}.ts
git -C "$repo" commit -qm rename
[[ $(run_preflight "$repo" "$repo/good.md" parent) != 0 ]]
grep -q 'update PRODUCT.md' "$work/log"
git -C "$repo" switch -qc sibling parent
printf 'Different documentation\n' >> "$repo/PRODUCT.md"
git -C "$repo" commit -qam sibling
git -C "$repo" switch -q -
[[ $(run_preflight "$repo" "$repo/good.md" sibling) != 0 ]]
grep -q 'update PRODUCT.md' "$work/log"
printf 'process.exit(0);\n' > "$repo/scripts/pr-guards.mjs"
git -C "$repo" commit -qam 'replace guard'
[[ $(run_preflight "$repo" "$repo/good.md" HEAD~1) != 0 ]]
grep -q 'Guard files changed' "$work/log"
echo 'pr-preflight fixture cases passed'
