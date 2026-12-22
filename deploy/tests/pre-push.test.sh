#!/usr/bin/env bash
# Tests .githooks/pre-push and the postinstall core.hooksPath setup.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"

cat > "$work/bin/pnpm" <<'EOS'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_PNPM_LOG"
case "$*" in
  *typecheck*) exit "${FAKE_TYPECHECK_RC:-0}" ;;
  *eslint*) exit "${FAKE_LINT_RC:-0}" ;;
  *) exit 0 ;;
esac
EOS
cat > "$work/bin/wxt" <<'EOS'
#!/usr/bin/env bash
exit 0
EOS
chmod +x "$work/bin/"*

test -x "$root/.githooks/pre-push" || { echo "FAIL: .githooks/pre-push is not executable" >&2; exit 1; }

repo="$work/repo"
remote="$work/remote.git"
mkdir -p "$repo/.githooks" "$repo/node_modules"
cp "$root/.githooks/pre-push" "$repo/.githooks/pre-push"
chmod +x "$repo/.githooks/pre-push"
git init -q "$repo"
git -C "$repo" symbolic-ref HEAD refs/heads/main
git -C "$repo" config user.name t
git -C "$repo" config user.email t@example.invalid
git -C "$repo" config commit.gpgsign false
git -C "$repo" config core.hooksPath .githooks
git init -q --bare "$remote"
git -C "$repo" remote add origin "$remote"
printf 'line one\n' > "$repo/README.md"
git -C "$repo" add README.md
git -C "$repo" commit -qm base
base=$(git -C "$repo" rev-parse HEAD)
printf 'line two\n' >> "$repo/README.md"
git -C "$repo" commit -qam second
head=$(git -C "$repo" rev-parse HEAD)

typecheck_rc=0
lint_rc=0
run_push() {
  local status=0
  : > "$work/pnpm.log"
  : > "$work/push.log"
  (cd "$repo" && PATH="$work/bin:$PATH" FAKE_PNPM_LOG="$work/pnpm.log" \
    FAKE_TYPECHECK_RC="$typecheck_rc" FAKE_LINT_RC="$lint_rc" \
    git push "$@") > "$work/push.log" 2>&1 || status=$?
  printf '%s\n' "$status"
}
expect_contains() { # file needle label
  grep -qF -- "$2" "$1" || { echo "FAIL: $3: missing '$2'" >&2; cat "$1" >&2; exit 1; }
}
expect_no_pnpm() {
  if [ -s "$work/pnpm.log" ]; then
    echo "FAIL: $1: pnpm should not have run" >&2
    cat "$work/pnpm.log" >&2
    exit 1
  fi
}

# A clean commit pushes normally and runs both checks.
status=$(run_push origin main)
[[ $status == 0 ]] || { echo "FAIL: clean push exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/pnpm.log" 'run typecheck' 'clean push'
expect_contains "$work/pnpm.log" 'exec eslint .' 'clean push'
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$head" ]] || { echo 'FAIL: clean push did not update remote' >&2; exit 1; }

# Only an unchanged checkout with a successful local pair may reuse checks.
mkdir -p "$repo/scripts"
cp "$root/scripts/local-checks.mjs" "$repo/scripts/"
echo node_modules > "$repo/.gitignore"
git -C "$repo" add scripts/local-checks.mjs .githooks .gitignore
git -C "$repo" commit -qm 'install local checks'
head=$(git -C "$repo" rev-parse HEAD)
local_checks() {
  (cd "$repo" && PATH="$work/bin:$PATH" FAKE_PNPM_LOG="$work/pnpm.log" node scripts/local-checks.mjs)
}
local_checks
mkdir -p "$repo/node_modules/.vite/vitest" "$repo/node_modules/.vitest-cache"
printf '{}' > "$repo/node_modules/.vitest-cache/manifest.json"
printf '{}' > "$repo/node_modules/.vite/vitest/results.json"
[[ $(run_push origin main) == 0 ]]
expect_contains "$work/push.log" 'reusing matching' 'matching local checks'
! grep -qE 'typecheck|eslint' "$work/pnpm.log" || exit 1
# Swap a source for an identical symlink between directory enumeration and open.
cat > "$work/swap.cjs" <<'EOS'
const fs = require('node:fs');
for (const method of ['openSync', 'readFileSync']) {
  const original = fs[method];
  fs[method] = (file, ...args) => {
    if (file === 'scripts/input.ts' && !fs.existsSync('../original.ts')) {
      fs.renameSync(file, '../original.ts');
      fs.symlinkSync('../../original.ts', file);
    }
    return original(file, ...args);
  };
}
require('node:module').syncBuiltinESMExports();
EOS
printf 'export {};' > "$repo/scripts/input.ts"
local_checks
if (cd "$repo" && PATH="$work/bin:$PATH" FAKE_PNPM_LOG="$work/pnpm.log" \
  node -r "$work/swap.cjs" scripts/local-checks.mjs reuse) > "$work/race.log" 2>&1; then
  echo 'FAIL: reused checks after a symlink swap' >&2
  exit 1
fi
[[ -L "$repo/scripts/input.ts" ]]
expect_contains "$work/race.log" 'Local check reuse unavailable' 'symlink swap'
rm "$repo/scripts/input.ts"
local_checks
printf 'changed' > "$repo/node_modules/dependency"
[[ $(run_push origin main:dep) == 0 ]]
expect_contains "$work/pnpm.log" 'run typecheck' 'changed dependency'
local_checks
if FAKE_LINT_RC=1 local_checks; then exit 1; fi
[[ $(run_push origin main:failed) == 0 ]]
expect_contains "$work/pnpm.log" 'exec eslint .' 'failed local checks'
local_checks

# A type error refuses the push.
printf 'line three\n' >> "$repo/README.md"
git -C "$repo" commit -qam third
third=$(git -C "$repo" rev-parse HEAD)
typecheck_rc=1
status=$(run_push origin main)
typecheck_rc=0
[[ $status != 0 ]] || { echo 'FAIL: push with type error succeeded' >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/push.log" 'type check failed' 'type failure message'
expect_contains "$work/push.log" 'pnpm -r --include-workspace-root run typecheck' 'type failure rerun command'
expect_contains "$work/push.log" 'git push --no-verify only in emergencies' 'type failure no-verify note'
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$head" ]] || { echo 'FAIL: refused type-error push changed remote' >&2; exit 1; }
if grep -qF 'exec eslint .' "$work/pnpm.log"; then echo 'FAIL: lint ran after type check failed' >&2; exit 1; fi

# A lint error refuses the push.
lint_rc=1
status=$(run_push origin main)
lint_rc=0
[[ $status != 0 ]] || { echo 'FAIL: push with lint error succeeded' >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/push.log" 'lint failed' 'lint failure message'
expect_contains "$work/push.log" 'pnpm exec eslint .' 'lint failure rerun command'
expect_contains "$work/push.log" 'git push --no-verify only in emergencies' 'lint failure no-verify note'
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$head" ]] || { echo 'FAIL: refused lint-error push changed remote' >&2; exit 1; }

# Once both checks pass, the same commit pushes.
status=$(run_push origin main)
[[ $status == 0 ]] || { echo "FAIL: clean retry exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$third" ]] || { echo 'FAIL: retry did not update remote' >&2; exit 1; }

# Deleting a branch skips the checks.
git -C "$repo" branch doomed
status=$(run_push origin doomed:refs/heads/doomed)
[[ $status == 0 ]] || { echo "FAIL: creating doomed branch exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
status=$(run_push origin --delete doomed)
[[ $status == 0 ]] || { echo "FAIL: branch deletion exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_no_pnpm 'branch deletion'
if git -C "$remote" show-ref --verify --quiet refs/heads/doomed; then echo 'FAIL: branch deletion left remote ref' >&2; exit 1; fi

# Pushing another commit that is not checked out skips with a message.
git -C "$repo" update-ref refs/remotes/origin/wip/x "$base"
status=$(run_push origin origin/wip/x:refs/heads/x)
[[ $status == 0 ]] || { echo "FAIL: pushing other commit exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_no_pnpm 'another commit'
expect_contains "$work/push.log" 'origin/wip/x' 'another commit skip message'
expect_contains "$work/push.log" 'not the commit checked out' 'another commit skip message'
[[ $(git -C "$remote" rev-parse refs/heads/x) == "$base" ]] || { echo 'FAIL: other commit was not pushed' >&2; exit 1; }

# A tag on a commit that is not checked out skips with a message.
git -C "$repo" tag old-tag "$base"
status=$(run_push origin refs/tags/old-tag)
[[ $status == 0 ]] || { echo "FAIL: pushing old tag exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_no_pnpm 'tag on other commit'
expect_contains "$work/push.log" 'refs/tags/old-tag' 'tag skip message'
expect_contains "$work/push.log" 'not the commit checked out' 'tag skip message'
[[ $(git -C "$remote" rev-parse refs/tags/old-tag) == "$base" ]] || { echo 'FAIL: tag was not pushed' >&2; exit 1; }

# A tag on the checked-out commit runs the checks, including an annotated tag.
git -C "$repo" tag -a current-tag -m current "$third"
status=$(run_push origin refs/tags/current-tag)
[[ $status == 0 ]] || { echo "FAIL: pushing tag on checked-out commit exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/pnpm.log" 'run typecheck' 'tag on HEAD'
expect_contains "$work/pnpm.log" 'exec eslint .' 'tag on HEAD'
if grep -qF 'skipping checks' "$work/push.log"; then echo 'FAIL: tag on checked-out commit was skipped' >&2; cat "$work/push.log" >&2; exit 1; fi
[[ $(git -C "$remote" rev-parse refs/tags/current-tag) == $(git -C "$repo" rev-parse refs/tags/current-tag) ]] || { echo 'FAIL: tag on checked-out commit was not pushed' >&2; exit 1; }

# Uncommitted changes to tracked files still run the checks and warn.
printf 'line four\n' >> "$repo/README.md"
git -C "$repo" commit -qam fourth
fourth=$(git -C "$repo" rev-parse HEAD)
printf 'uncommitted\n' >> "$repo/README.md"
status=$(run_push origin main)
[[ $status == 0 ]] || { echo "FAIL: dirty push exited $status" >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/pnpm.log" 'run typecheck' 'dirty push'
expect_contains "$work/pnpm.log" 'exec eslint .' 'dirty push'
expect_contains "$work/push.log" 'uncommitted changes to tracked files' 'dirty warning'
expect_contains "$work/push.log" 'files on disk' 'dirty warning'
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$fourth" ]] || { echo 'FAIL: dirty push did not update remote' >&2; exit 1; }
git -C "$repo" checkout -- README.md

# Missing node_modules fails with the install hint.
printf 'line five\n' >> "$repo/README.md"
git -C "$repo" commit -qam fifth
mv "$repo/node_modules" "$work/node_modules.moved"
status=$(run_push origin main)
mv "$work/node_modules.moved" "$repo/node_modules"
[[ $status != 0 ]] || { echo 'FAIL: push without node_modules succeeded' >&2; cat "$work/push.log" >&2; exit 1; }
expect_contains "$work/push.log" 'Run pnpm install first' 'missing node_modules'
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$fourth" ]] || { echo 'FAIL: refused missing-node_modules push changed remote' >&2; exit 1; }

# Conflict markers refuse the push, also in a commit that is not checked out.
printf '%s HEAD\nours\n=======\ntheirs\n%s other\n' '<<<<<<<' '>>>>>>>' >> "$repo/README.md"
git -C "$repo" commit -qam marked
git -C "$repo" update-ref refs/remotes/origin/wip/marked HEAD
status=$(run_push origin main)
[[ $status != 0 ]] || { echo 'FAIL: push with conflict markers succeeded' >&2; exit 1; }
expect_no_pnpm 'conflict markers'
expect_contains "$work/push.log" 'has merge conflict markers' 'conflict marker message'
expect_contains "$work/push.log" 'README.md:' 'conflict marker file'
git -C "$repo" revert --no-edit HEAD > /dev/null
status=$(run_push origin origin/wip/marked:refs/heads/marked)
[[ $status != 0 ]] || { echo 'FAIL: push of another marked commit succeeded' >&2; exit 1; }
[[ $(git -C "$remote" rev-parse refs/heads/main) == "$fourth" ]] || { echo 'FAIL: refused marked push changed remote' >&2; exit 1; }

# postinstall enables .githooks, leaves an existing value alone, and works outside git.
postinstall=$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).scripts.postinstall)" "$root/package.json")

nongit="$work/nongit"
mkdir -p "$nongit"
if git -C "$nongit" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "FAIL: test temp dir $nongit is inside a git repository" >&2
  exit 1
fi
status=0
(cd "$nongit" && PATH="$work/bin:$PATH" bash -c "$postinstall") > "$work/postinstall-nongit.log" 2>&1 || status=$?
[[ $status == 0 ]] || { echo "FAIL: postinstall outside git exited $status" >&2; cat "$work/postinstall-nongit.log" >&2; exit 1; }

fresh="$work/fresh"
git init -q "$fresh"
status=0
(cd "$fresh" && PATH="$work/bin:$PATH" bash -c "$postinstall") > "$work/postinstall-fresh.log" 2>&1 || status=$?
[[ $status == 0 ]] || { echo "FAIL: postinstall in fresh repo exited $status" >&2; cat "$work/postinstall-fresh.log" >&2; exit 1; }
[[ $(git -C "$fresh" config --get core.hooksPath) == '.githooks' ]] || { echo 'FAIL: postinstall did not set core.hooksPath' >&2; exit 1; }

keep="$work/keep"
git init -q "$keep"
git -C "$keep" config core.hooksPath other/hooks
status=0
(cd "$keep" && PATH="$work/bin:$PATH" bash -c "$postinstall") > "$work/postinstall-keep.log" 2>&1 || status=$?
[[ $status == 0 ]] || { echo "FAIL: postinstall with existing hooksPath exited $status" >&2; cat "$work/postinstall-keep.log" >&2; exit 1; }
[[ $(git -C "$keep" config --get core.hooksPath) == 'other/hooks' ]] || { echo 'FAIL: postinstall overwrote core.hooksPath' >&2; exit 1; }
expect_contains "$work/postinstall-keep.log" 'core.hooksPath is already set to other/hooks' 'existing hooksPath note'

echo 'pre-push fixture cases passed'
