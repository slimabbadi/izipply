#!/usr/bin/env bash
# Runs every *.test.sh in this folder side by side. Prints the log of each one that fails, and fails if any does or
# if there is none. A new test file is picked up by its name. CI and `pnpm check` run this.
# Usage: deploy/tests/run-all.sh [directory]
set -euo pipefail

dir=${1:-$(dirname "$0")}
shopt -s nullglob
tests=("$dir"/*.test.sh)
if [ "${#tests[@]}" -eq 0 ]; then
  echo "No *.test.sh found in $dir" >&2
  exit 1
fi

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

pids=()
for test in "${tests[@]}"; do
  bash "$test" </dev/null >"$logs/${test##*/}.log" 2>&1 &
  pids+=($!)
done

failed=0
for index in "${!tests[@]}"; do
  name=${tests[index]##*/}
  status=0
  wait "${pids[index]}" || status=$?
  if [ "$status" -eq 0 ]; then
    echo "ok   $name"
  else
    failed=$((failed + 1))
    echo "FAIL $name (exit $status)"
    cat "$logs/$name.log"
  fi
done

echo "${#tests[@]} test scripts, $failed failed."
[ "$failed" -eq 0 ]
