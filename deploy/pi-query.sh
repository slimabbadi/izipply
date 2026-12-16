#!/usr/bin/env bash
# Runs one read-only SQL query against the owner's production database on the Pi.
# Meant to be run from the lead's machine:
#   ssh <pi> 'bash /opt/jobfill/app/deploy/pi-query.sh -' < query.sql
# or with a file already on the Pi:
#   ssh <pi> 'bash /opt/jobfill/app/deploy/pi-query.sh /opt/jobfill/app/deploy/queries/status-disagrees-newest-event.sql'
# The input must be a single SELECT-type statement: no writes, no multiple statements and no
# psql meta-commands. It runs as jobfill_ro inside BEGIN READ ONLY ... ROLLBACK, on top of
# the role's own read-only defaults. See deploy/pi-readonly-role.sql.
set -euo pipefail

usage() {
  echo "usage: $0 <file.sql | ->" >&2
  exit 2
}

validate_sql() {
  local code
  code=$(cat <<'PY'
import re
import sys

sql = sys.stdin.read()
out = []
i = 0
n = len(sql)
forbidden = {
    "INSERT", "UPDATE", "DELETE", "ALTER", "DROP",
    "CREATE", "GRANT", "TRUNCATE", "COPY",
}

while i < n:
    c = sql[i]
    if c == "-" and i + 1 < n and sql[i + 1] == "-":
        j = sql.find("\n", i + 2)
        if j == -1:
            j = n
        out.append(" " * (j - i))
        i = j
    elif c == "/" and i + 1 < n and sql[i + 1] == "*":
        depth = 1
        j = i + 2
        while j < n and depth:
            if sql.startswith("/*", j):
                depth += 1
                j += 2
            elif sql.startswith("*/", j):
                depth -= 1
                j += 2
            else:
                j += 1
        out.append(" " * (j - i))
        i = j
    elif c == "'":
        escaped = (
            i > 0
            and sql[i - 1] in "eE"
            and (i < 2 or not (sql[i - 2].isalnum() or sql[i - 2] in "_$"))
        )
        j = i + 1
        while j < n:
            if sql[j] == "'":
                if j + 1 < n and sql[j + 1] == "'":
                    j += 2
                    continue
                j += 1
                break
            if escaped and sql[j] == "\\":
                j += 2
                continue
            j += 1
        out.append(" " * (j - i))
        i = j
    elif c == '"':
        j = i + 1
        while j < n:
            if sql[j] == '"':
                if j + 1 < n and sql[j + 1] == '"':
                    j += 2
                    continue
                j += 1
                break
            j += 1
        out.append(" " * (j - i))
        i = j
    elif c == "$" and (m := re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", sql[i:])):
        tag = m.group(0)
        end = sql.find(tag, i + len(tag))
        j = n if end == -1 else end + len(tag)
        out.append(" " * (j - i))
        i = j
    elif c == "\\":
        sys.stderr.write("pi-query: psql meta-commands are not allowed\n")
        sys.exit(1)
    else:
        out.append(c)
        i += 1

masked = "".join(out)
statements = [part.strip() for part in masked.split(";") if part.strip()]
if not statements:
    sys.stderr.write("pi-query: no SQL statement found\n")
    sys.exit(1)
if len(statements) > 1:
    sys.stderr.write("pi-query: only one SQL statement is allowed\n")
    sys.exit(1)

words = {w.upper() for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", statements[0])}
bad = sorted(words & forbidden)
if bad:
    sys.stderr.write("pi-query: refused keyword(s): " + ", ".join(bad) + "\n")
    sys.exit(1)
PY
)
  python3 -c "$code" <<<"$1"
}

main() {
  local path container=${JOBFILL_DB_CONTAINER:-jobfill-prod-db-1} sql
  (( $# == 1 )) || usage
  path=$1
  if [[ $path == - ]]; then
    sql=$(cat)
  elif [[ -f $path && -r $path ]]; then
    sql=$(cat -- "$path")
  else
    echo "pi-query: cannot read $path" >&2
    exit 1
  fi
  validate_sql "$sql"
  {
    printf 'BEGIN READ ONLY;\n'
    printf '%s\n' "$sql"
    printf ';\nROLLBACK;\n'
  } | docker exec -i "$container" psql -U jobfill_ro -d jobfill \
    -v ON_ERROR_STOP=1 --no-psqlrc -At -F ' | '
}

main "$@"
