#!/usr/bin/env bash
# Puts the newest released extension into the folder a browser loads it from ("Load unpacked"), which no
# release reaches by itself. Safe to run often: it does nothing unless the release is newer than the folder.
# The browser still needs a press on reload in chrome://extensions, and a desktop notification asks for it.
# Usage: scripts/update-extension.sh [folder]   (default: this checkout's dist/chrome-mv3)
set -euo pipefail

main() {
  local dir=${1:-$(cd "$(dirname "$0")/.." && pwd)/dist/chrome-mv3}
  local api=https://api.github.com/repos/slimabbadi/izipply/releases/latest
  # Only a folder that already holds izipply is ever written to.
  jq -e '.name == "izipply"' "$dir/manifest.json" >/dev/null 2>&1 || { echo "no izipply extension in $dir" >&2; exit 1; }
  exec 9<"$dir"
  flock -n 9 || { echo "another update is running"; exit 0; }

  local release have want url digest
  release=$(curl -fsSL --max-time 30 "$api")
  have=$(jq -r .version "$dir/manifest.json")
  want=$(jq -r '.tag_name | ltrimstr("v")' <<<"$release")
  [[ $want =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "unexpected release tag: $want" >&2; exit 1; }
  # A local build is newer than its release (0.9.26.3 after 0.9.26), so it is left alone.
  [[ $(printf '%s\n' "$have" "$want" | sort -V | tail -1) != "$have" ]] || exit 0

  url=$(jq -r '.assets[] | select(.name == "izipply-chrome.zip") | .browser_download_url' <<<"$release")
  digest=$(jq -r '.assets[] | select(.name == "izipply-chrome.zip") | .digest // "" | ltrimstr("sha256:")' <<<"$release")
  # The release exists a moment before its zip does. The next run finds it.
  [[ -n $url && $digest =~ ^[0-9a-f]{64}$ ]] || { echo "release $want has no checked zip yet" >&2; exit 1; }

  work=$(mktemp -d)
  trap 'rm -rf -- "$work"' EXIT
  curl -fsSL --max-time 120 -o "$work/x.zip" "$url"
  sha256sum --check --status <<<"$digest  $work/x.zip" || { echo "the $want zip does not match its checksum" >&2; exit 1; }
  unzip -q "$work/x.zip" -d "$work/new"
  jq -e --arg version "$want" '.name == "izipply" and .version == $version' "$work/new/manifest.json" >/dev/null \
    || { echo "the zip is not izipply $want" >&2; exit 1; }

  # By content: files in the zip can share a size and date with the old ones. Old files stay, because the browser
  # reads them until it reloads. The manifest goes last, so a copy that was cut short is done again.
  rsync -a --checksum --exclude=/manifest.json "$work/new/" "$dir/"
  cp "$work/new/manifest.json" "$work/manifest.json"
  rsync -a --checksum "$work/manifest.json" "$dir/manifest.json"
  echo "extension $have -> $want in $dir"
  notify-send -u critical "izipply $want is ready" "Press reload on izipply in chrome://extensions." 2>/dev/null || true
}

main "$@"
