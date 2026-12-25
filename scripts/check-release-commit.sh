#!/usr/bin/env bash
# Fails unless the commit is on origin/master, so a tag on unmerged code releases nothing. release.yml runs this first.
# Usage: scripts/check-release-commit.sh <commit>   (needs a full clone: actions/checkout with fetch-depth: 0)
set -euo pipefail

fail() {
  echo "::error title=Release commit::$*" >&2
  exit 1
}

commit=${1:-}
[ -n "$commit" ] || fail "No commit to check."
# A shallow clone lacks history, so it cannot tell what is on master.
shallow=$(git rev-parse --is-shallow-repository)
[ "$shallow" = false ] || fail "This is a shallow clone; check out with fetch-depth: 0."
git fetch --quiet --no-tags origin +refs/heads/master:refs/remotes/origin/master || fail "Could not fetch master from origin."
git merge-base --is-ancestor "$commit" refs/remotes/origin/master ||
  fail "$commit is not on master. Merge it, then tag the commit on master."
echo "$commit is on master."
