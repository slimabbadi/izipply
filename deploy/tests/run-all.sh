#!/usr/bin/env bash
# Runs every *.test.sh in this folder side by side. Prints the log of each one that fails, and fails if any does or
# if there is none. A new test file is picked up by its name. CI and `pnpm check` run this.
# A script still running after RUN_ALL_TIMEOUT seconds (default 120) is ended with everything it started, and killed
# RUN_ALL_GRACE seconds (default 10) later if it is still there.
# Usage: deploy/tests/run-all.sh [directory]
set -euo pipefail

dir=${1:-$(dirname "$0")}
limit=${RUN_ALL_TIMEOUT:-120}
grace=${RUN_ALL_GRACE:-10}
shopt -s nullglob
tests=("$dir"/*.test.sh)
if [ "${#tests[@]}" -eq 0 ]; then
  echo "No *.test.sh found in $dir" >&2
  exit 1
fi

logs=$(mktemp -d)
pids=()
watchdog=
# KILL, because a subshell that has only just started can lose a TERM. The watchdog would then sleep on and keep this
# script's output open until the limit.
trap '[ -z "$watchdog" ] || kill -KILL -- "-$watchdog" 2>/dev/null || true; rm -rf "$logs"' EXIT

# Job control gives every background job a process group of its own, so `kill -- -PID` reaches all that a script
# started, each process once. `timeout` signals the script twice, which can kill the cleanup its first signal began.
set -m
cancel() {
  kill -TERM -- "${pids[@]/#/-}" 2>/dev/null || true
  wait "${pids[@]}" 2>/dev/null || true
  exit 143
}
trap cancel HUP INT TERM
for test in "${tests[@]}"; do
  bash "$test" </dev/null >"$logs/${test##*/}.log" 2>&1 &
  pids+=($!)
done

# One limit for all of them, since they start together.
(
  sleep "$limit"
  late=()
  for index in "${!pids[@]}"; do
    kill -0 "${pids[index]}" 2>/dev/null || continue
    : >"$logs/${tests[index]##*/}.late"
    kill -TERM -- "-${pids[index]}" 2>/dev/null || true
    late+=("-${pids[index]}")
  done
  sleep "$grace"
  [ "${#late[@]}" -eq 0 ] || kill -KILL -- "${late[@]}" 2>/dev/null || true
) &
watchdog=$!

failed=0
for index in "${!tests[@]}"; do
  name=${tests[index]##*/}
  status=0
  wait "${pids[index]}" 2>/dev/null || status=$?
  if [ -e "$logs/$name.late" ]; then
    echo "FAIL $name (timed out after $limit s, exit $status)"
    # A child that ignored the signal outlives the script; end what is left of its group.
    kill -KILL -- "-${pids[index]}" 2>/dev/null || true
  elif [ "$status" -ne 0 ]; then
    echo "FAIL $name (exit $status)"
  else
    echo "ok   $name"
    continue
  fi
  failed=$((failed + 1))
  cat "$logs/$name.log"
done

echo "${#tests[@]} test scripts, $failed failed."
[ "$failed" -eq 0 ]
