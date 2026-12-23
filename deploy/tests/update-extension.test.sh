#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"
export PATH="$work/bin:$PATH" WORK="$work"

# The network and the desktop are the only fakes.
cat > "$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
while (($#)); do case $1 in -o) out=$2; shift ;; esac; url=$1; shift; done
echo "$url" >>"$WORK/curl.log"
if [[ -n ${out:-} ]]; then cp "$WORK/release.zip" "$out"; else cat "$WORK/release.json"; fi
EOF
cat > "$work/bin/notify-send" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$WORK/notify.log"
EOF
chmod +x "$work/bin/"*

fail() { echo "FAIL: $1" >&2; cat "$work/out" >&2; exit 1; }

publish() { # version, version in the zip, digest override
  rm -rf "$work/src" "$work/release.zip"; mkdir -p "$work/src/chunks"
  printf '{"name":"izipply","version":"%s"}' "$2" >"$work/src/manifest.json"
  echo "new $1" >"$work/src/background.js"; echo "$1" >"$work/src/chunks/$1.js"
  touch -d 2000-01-01 "$work/src/"*.js*
  (cd "$work/src" && zip -qr "$work/release.zip" .)
  local digest=${3:-$(sha256sum "$work/release.zip" | cut -d' ' -f1)}
  printf '{"tag_name":"v%s","assets":[{"name":"izipply-chrome.zip","browser_download_url":"https://x.test/zip","digest":"sha256:%s"}]}' \
    "$1" "$digest" >"$work/release.json"
}

install_version() {
  rm -rf "$work/ext"; mkdir -p "$work/ext/chunks"; : >"$work/curl.log"; : >"$work/notify.log"
  printf '{"name":"izipply","version":"%s"}' "$1" >"$work/ext/manifest.json"
  echo "old $1" >"$work/ext/background.js"; echo old >"$work/ext/chunks/old.js"
  # Same size and date as the release's files: only the content tells them apart.
  touch -d 2000-01-01 "$work/ext/"*.js*
}

update() { bash "$root/scripts/update-extension.sh" "$work/ext" >"$work/out" 2>&1; }
version() { jq -r .version "$work/ext/manifest.json"; }

publish 0.9.10 0.9.10; install_version 0.9.09
update || fail "a newer release installs"
[[ $(version) == 0.9.10 && $(cat "$work/ext/background.js") == "new 0.9.10" ]] || fail "files with the same size and date are replaced"
[[ -f "$work/ext/chunks/old.js" ]] || fail "files the running browser still reads stay"
grep -q "0.9.10 is ready" "$work/notify.log" || fail "the owner is asked to reload"

: >"$work/notify.log"; : >"$work/curl.log"
update || fail "an up-to-date folder is fine"
[[ $(wc -l <"$work/curl.log") == 1 && ! -s $work/notify.log ]] || fail "nothing is downloaded or said twice"

publish 0.9.9 0.9.9; install_version 0.9.10
update || fail "an older release is fine"; [[ $(version) == 0.9.10 ]] || fail "0.9.9 is older than 0.9.10"
publish 0.9.10 0.9.10; install_version 0.9.10.3
update || fail "a local build is fine"; [[ $(version) == 0.9.10.3 ]] || fail "a local build is kept"

publish 0.9.10 0.9.10 "$(printf '0%.0s' {1..64})"; install_version 0.9.9
if update; then fail "a wrong checksum is refused"; fi
[[ $(version) == 0.9.9 && $(cat "$work/ext/background.js") == "old 0.9.9" ]] || fail "a refused zip changes nothing"
publish 0.9.10 0.9.8; install_version 0.9.9
if update; then fail "a zip of another version is refused"; fi
[[ $(version) == 0.9.9 ]] || fail "a zip of another version changes nothing"

install_version 0.9.9; echo '{"name":"other","version":"0.0.1"}' >"$work/ext/manifest.json"
if update; then fail "another extension's folder is refused"; fi
[[ $(cat "$work/ext/background.js") == "old 0.9.9" && ! -s $work/curl.log ]] || fail "another extension's folder is untouched"

echo "update-extension: ok"
