#!/usr/bin/env bash
# Runs the visual specs (e2e/00-visual.spec.ts) with the browser in the Playwright Docker image for the installed
# Playwright version: Ubuntu 24.04 and the same Chromium build as CI, so the pixels match whatever distro you run on.
# The app, Postgres and the test run on the host as usual; only the browser is in the container, which shares the host's
# network so it reaches the dev server on 127.0.0.1.
#
#   pnpm e2e:visual           compare against the committed baselines
#   pnpm e2e:visual:update    re-render them. Review the PNG diff in the PR: a changed baseline is a changed design.
#
# Extra arguments go to `playwright test`. Needs Docker and a built extension (`pnpm build`, or let global setup build it).
set -euo pipefail

cd "$(dirname "$0")/.."
version=$(node -p "require('@playwright/test/package.json').version")
image="mcr.microsoft.com/playwright:v${version}-noble"
free_port() {
  node -e 'const server = require("node:net").createServer(); server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => console.log(port)); });'
}
port="${VISUAL_BROWSER_PORT:-$(free_port)}"
if [[ ! $port =~ ^[0-9]+$ ]]; then
  echo "Could not choose a free port for the visual browser server." >&2
  exit 1
fi
name="izipply-visual-browser-$$-$RANDOM"

docker run --detach --rm --init --ipc=host --network host --name "$name" "$image" \
  npx --yes "playwright@${version}" run-server --host 127.0.0.1 --port "$port" >/dev/null
trap 'docker stop "$name" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 60); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then break; fi
  sleep 1
done
if ! (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
  echo "The browser server in $image did not start on port $port." >&2
  docker logs "$name" >&2 || true
  exit 1
fi

PW_TEST_CONNECT_WS_ENDPOINT="ws://127.0.0.1:${port}/" JOBFILL_E2E_SKIP_BUILD="${JOBFILL_E2E_SKIP_BUILD:-1}" JOBFILL_E2E_VISUAL=1 \
  pnpm exec playwright test e2e/00-visual.spec.ts "$@"
