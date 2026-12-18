# Release status

`scripts/release-status.mjs` is a read-only status command for the public release state. It runs
without authentication, reads no tokens or environment secrets, and does not deploy, restart or
write anything.

```sh
node scripts/release-status.mjs
node scripts/release-status.mjs --check-demo
node scripts/release-status.mjs --pi pi@example.tailnet.ts.net
node scripts/release-status.mjs --extension-dist dist/chrome-mv3
```

It reports one line per check, marked `OK`, `MISMATCH` or `UNKNOWN`:

- **Release:** the repository's default branch and its head commit versus the latest published
  GitHub release and its tag commit. A difference is a mismatch; a missing release or API failure
  is unknown.
- **GHCR:** `ghcr.io/slimabbadi/jobfill-web:<release>` and
  `ghcr.io/slimabbadi/jobfill-worker:<release>` (the image names still use `jobfill`). It uses an
  anonymous pull token. A missing image is a mismatch; a registry error is unknown.
- **Website and demo:** reuses `scripts/site-watch.mjs` checks for the public site, including the
  `/board` 404 and the `/en/demo` redirect. The demo page check is skipped by default because a
  request creates a public demo visitor schema; pass `--check-demo` to include it.
- **Deployed revisions:** reads the public GitHub deployment records for `vercel-site` and
  `vercel-demo` and uses their latest successful deployment's commit. A known revision that differs
  from the latest release is a mismatch; missing or failed deployment records are unknown.
- **Pi:** skipped by default. Pass `--pi <ssh-host>` to run the read-only
  `deploy/pi-smoke.sh` on the server over ssh (`BatchMode=yes`, 10 s connect timeout) and compare
  the web and worker image tags with the latest release. Health failures are mismatches; an
  unreachable host is unknown.
- **Extension artifact:** reads `dist/chrome-mv3/manifest.json` (or `--extension-dist <dir>`) and
  compares its version with the latest release tag. No built manifest or an unknown release is
  unknown; a different version is a mismatch.

`UNKNOWN` means the value could not be verified (or an optional target was not enabled), while
`MISMATCH` means a known value disagreed with what is expected. Exit code is `0` when there are no
mismatches (unknowns do not fail), `1` when any check is a mismatch, and `2` for invalid arguments.
