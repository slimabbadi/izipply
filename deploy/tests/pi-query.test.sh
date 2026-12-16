#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"

cat > "$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
{
  for arg in "$@"; do printf '[%s]' "$arg"; done
  printf '\n'
} >>"$DOCKER_LOG"
cat >"$DOCKER_STDIN"
printf 'row1 | row2\n'
EOF
chmod +x "$work/bin/docker"

export PATH="$work/bin:$PATH" DOCKER_LOG="$work/docker.log" DOCKER_STDIN="$work/stdin"

run_ok() { # sql
  : >"$DOCKER_LOG"
  : >"$DOCKER_STDIN"
  printf '%s' "$1" | bash "$root/deploy/pi-query.sh" - >"$work/out" 2>"$work/err"
}

run_refused() { # expected error regex, sql
  : >"$DOCKER_LOG"
  : >"$DOCKER_STDIN"
  if printf '%s' "$2" | bash "$root/deploy/pi-query.sh" - >"$work/out" 2>"$work/err"; then
    echo "unexpected success for: $2" >&2
    exit 1
  fi
  if [[ -s $DOCKER_LOG ]]; then
    echo "docker was called for refused input: $2" >&2
    cat "$DOCKER_LOG" >&2
    exit 1
  fi
  grep -qE "$1" "$work/err" || { cat "$work/err" >&2; exit 1; }
}

# A read-only SELECT passes through wrapped in a read-only transaction and rolls back.
run_ok 'SELECT count(*) FROM jobs;'
[[ $(cat "$work/out") == 'row1 | row2' ]]
[[ $(cat "$DOCKER_LOG") == '[exec][-i][jobfill-prod-db-1][psql][-U][jobfill_ro][-d][jobfill][-v][ON_ERROR_STOP=1][--no-psqlrc][-At][-F][ | ]' ]]
[[ $(cat "$DOCKER_STDIN") == $'BEGIN READ ONLY;\nSELECT count(*) FROM jobs;\n;\nROLLBACK;' ]]

# The query can come from a file, and a missing semicolon is still terminated before ROLLBACK.
printf 'SELECT 1 FROM jobs' >"$work/query.sql"
: >"$DOCKER_LOG"
: >"$DOCKER_STDIN"
bash "$root/deploy/pi-query.sh" "$work/query.sql" >"$work/out" 2>"$work/err"
[[ $(cat "$DOCKER_STDIN") == $'BEGIN READ ONLY;\nSELECT 1 FROM jobs\n;\nROLLBACK;' ]]

# Keywords and semicolons inside strings, quoted identifiers, dollar quotes and comments are fine.
run_ok "-- INSERT UPDATE DELETE
SELECT 'DROP; CREATE', \"ALTER\", \$tag\$GRANT; COPY\$tag\$, 'a\\b' /* TRUNCATE */ FROM jobs;"
[[ $(grep -c '^\[' "$DOCKER_LOG") == 1 ]]

# A trailing comment after the statement does not count as a second statement.
run_ok $'SELECT 1; -- trailing comment'
[[ $(grep -c '^\[' "$DOCKER_LOG") == 1 ]]

# Each refused keyword is rejected, in upper or lower case, before docker runs.
for keyword in INSERT UPDATE DELETE ALTER DROP CREATE GRANT TRUNCATE COPY; do
  run_refused 'refused keyword' "$keyword jobs;"
  run_refused 'refused keyword' "select ${keyword,,} jobs;"
done

# More than one statement is refused.
run_refused 'only one SQL statement' 'SELECT 1; SELECT 2;'
run_refused 'only one SQL statement' $'SELECT 1;\nSELECT 2'
# A psql meta-command is refused, alone or after a statement.
run_refused 'meta-commands' '\dt'
run_refused 'meta-commands' $'SELECT 1;\n\\dt'
# Empty input and an unreadable file fail before docker.
run_refused 'no SQL statement' '   -- only a comment'
if bash "$root/deploy/pi-query.sh" "$work/missing.sql" >"$work/out" 2>"$work/err"; then
  echo "missing file unexpectedly succeeded" >&2
  exit 1
fi
grep -q 'cannot read' "$work/err"
if bash "$root/deploy/pi-query.sh" >"$work/out" 2>"$work/err"; then
  echo "missing argument unexpectedly succeeded" >&2
  exit 1
fi
grep -q 'usage:' "$work/err"

echo 'pi-query fixture cases passed'
