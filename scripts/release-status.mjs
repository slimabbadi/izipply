// Read-only release status: compares the default branch with the latest published release,
// checks the release images on GHCR, the public website/demo, known Vercel deployments from GitHub,
// optional Pi smoke output and the local extension build. Everything is unauthenticated and safe
// to run by default: no tokens or environment secrets are read, and the demo page is skipped
// because requesting it creates a public demo visitor schema. Enable it with --check-demo.
// Usage: node scripts/release-status.mjs [--check-demo] [--pi <ssh-host>] [--extension-dist <dir>]
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS, REQUEST_TIMEOUT_MS, runSiteWatch } from './site-watch.mjs';

export const REPO = 'slimabbadi/izipply';
export const GHCR_OWNER = 'slimabbadi';
/** Image repository names on GHCR; they still use the older jobfill name. */
export const IMAGE_NAMES = { web: 'jobfill-web', worker: 'jobfill-worker' };
export const DEPLOY_ENVIRONMENTS = { website: 'vercel-site', demo: 'vercel-demo' };
export const PI_SCRIPT = '/opt/jobfill/app/deploy/pi-smoke.sh';
export const STATE_LABELS = { ok: 'OK', mismatch: 'MISMATCH', unknown: 'UNKNOWN' };
export const WEBSITE_CHECKS = CHECKS.filter((check) => new URL(check.url).hostname !== 'demo.izipply.com');
export const DEMO_CHECKS = CHECKS.filter((check) => new URL(check.url).hostname === 'demo.izipply.com');

const defaultExtensionDist = fileURLToPath(new URL('../dist/chrome-mv3/', import.meta.url));
const API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'izipply-release-status',
};
const MANIFEST_ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class TimeoutError extends Error {}

function shortSha(sha) {
  return typeof sha === 'string' && sha ? sha.slice(0, 7) : 'unknown';
}

function requestError(error) {
  if (error instanceof TimeoutError || error?.name === 'AbortError') {
    return error instanceof Error && error.message ? error.message : 'timed out';
  }
  const message = error instanceof Error ? error.message : String(error);
  return `request failed: ${message.replace(/\s+/g, ' ').trim() || 'unknown error'}`;
}

async function request(fetchImpl, url, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(`timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const work = Promise.resolve().then(() => fetchImpl(url, { ...init, signal: controller.signal }));
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson(fetchImpl, url, headers, timeoutMs) {
  try {
    const response = await request(fetchImpl, url, { headers }, timeoutMs);
    if (!response.ok) return { ok: false, status: response.status, reason: `HTTP ${response.status}` };
    const data = await response.json();
    return { ok: true, data };
  } catch (error) {
    return { ok: false, reason: requestError(error) };
  }
}

async function readRelease(fetchImpl, timeoutMs) {
  const [repoResult, releaseResult] = await Promise.all([
    requestJson(fetchImpl, `https://api.github.com/repos/${REPO}`, API_HEADERS, timeoutMs),
    requestJson(fetchImpl, `https://api.github.com/repos/${REPO}/releases/latest`, API_HEADERS, timeoutMs),
  ]);

  const defaultBranch = { name: null, sha: null, state: 'unknown', reason: null };
  if (repoResult.ok && typeof repoResult.data?.default_branch === 'string' && repoResult.data.default_branch) {
    defaultBranch.name = repoResult.data.default_branch;
    const commit = await requestJson(
      fetchImpl,
      `https://api.github.com/repos/${REPO}/commits/${encodeURIComponent(defaultBranch.name)}`,
      API_HEADERS,
      timeoutMs,
    );
    if (commit.ok && typeof commit.data?.sha === 'string' && commit.data.sha) {
      defaultBranch.sha = commit.data.sha;
      defaultBranch.state = 'ok';
    } else {
      defaultBranch.reason = commit.ok ? 'commit response had no sha' : commit.reason;
    }
  } else {
    defaultBranch.reason = repoResult.ok ? 'repository response had no default_branch' : repoResult.reason;
  }

  const latestRelease = { tag: null, sha: null, publishedAt: null, state: 'unknown', reason: null };
  if (releaseResult.status === 404) {
    latestRelease.reason = 'no published release';
  } else if (!releaseResult.ok) {
    latestRelease.reason = releaseResult.reason;
  } else if (typeof releaseResult.data?.tag_name === 'string' && releaseResult.data.tag_name) {
    latestRelease.tag = releaseResult.data.tag_name;
    latestRelease.publishedAt = typeof releaseResult.data.published_at === 'string'
      ? releaseResult.data.published_at
      : null;
    const commit = await requestJson(
      fetchImpl,
      `https://api.github.com/repos/${REPO}/commits/${encodeURIComponent(latestRelease.tag)}`,
      API_HEADERS,
      timeoutMs,
    );
    if (commit.ok && typeof commit.data?.sha === 'string' && commit.data.sha) {
      latestRelease.sha = commit.data.sha;
      latestRelease.state = 'ok';
    } else {
      latestRelease.reason = commit.ok ? 'commit response had no sha' : commit.reason;
    }
  } else {
    latestRelease.reason = 'release response had no tag_name';
  }

  let comparison;
  if (defaultBranch.sha && latestRelease.sha) {
    const same = defaultBranch.sha === latestRelease.sha;
    comparison = {
      state: same ? 'ok' : 'mismatch',
      detail: same
        ? `${defaultBranch.name} ${shortSha(defaultBranch.sha)} matches ${latestRelease.tag} ${shortSha(latestRelease.sha)}`
        : `${defaultBranch.name} ${shortSha(defaultBranch.sha)} differs from ${latestRelease.tag} ${shortSha(latestRelease.sha)}`,
    };
  } else {
    const branch = defaultBranch.sha ? `${defaultBranch.name} ${shortSha(defaultBranch.sha)}` : 'unknown';
    const release = latestRelease.sha ? `${latestRelease.tag} ${shortSha(latestRelease.sha)}` : 'unknown';
    const reason = defaultBranch.reason ?? latestRelease.reason;
    comparison = {
      state: 'unknown',
      detail: `default branch ${branch}, latest release ${release}${reason ? ` (${reason})` : ''}`,
    };
  }

  return { defaultBranch, latestRelease, comparison };
}

async function checkGhcrImage(target, tag, fetchImpl, timeoutMs) {
  const repository = `${GHCR_OWNER}/${IMAGE_NAMES[target]}`;
  const image = `ghcr.io/${repository}:${tag ?? 'latest'}`;
  if (!tag) return { target, image, state: 'unknown', detail: `${image} — latest release tag unknown` };

  let token;
  try {
    const response = await request(
      fetchImpl,
      `https://ghcr.io/token?service=ghcr.io&scope=repository:${repository}:pull`,
      { headers: { Accept: 'application/json' } },
      timeoutMs,
    );
    if (!response.ok) {
      return {
        target,
        image,
        state: 'unknown',
        detail: `${image} — token request answered HTTP ${response.status}`,
      };
    }
    const data = await response.json();
    token = typeof data?.token === 'string' && data.token
      ? data.token
      : (typeof data?.access_token === 'string' ? data.access_token : null);
    if (!token) return { target, image, state: 'unknown', detail: `${image} — token response had no token` };
  } catch (error) {
    return { target, image, state: 'unknown', detail: `${image} — ${requestError(error)}` };
  }

  try {
    const response = await request(
      fetchImpl,
      `https://ghcr.io/v2/${repository}/manifests/${encodeURIComponent(tag)}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: MANIFEST_ACCEPT } },
      timeoutMs,
    );
    if (response.status === 200) {
      return { target, image, state: 'ok', detail: `${image} available` };
    }
    if (response.status === 404 || response.status === 401 || response.status === 403) {
      return {
        target,
        image,
        state: 'mismatch',
        detail: `${image} missing (HTTP ${response.status})`,
      };
    }
    return {
      target,
      image,
      state: 'unknown',
      detail: `${image} — registry answered HTTP ${response.status}`,
    };
  } catch (error) {
    return { target, image, state: 'unknown', detail: `${image} — ${requestError(error)}` };
  }
}

async function readDeployment(environment, fetchImpl, timeoutMs) {
  const list = await requestJson(
    fetchImpl,
    `https://api.github.com/repos/${REPO}/deployments?environment=${encodeURIComponent(environment)}&per_page=10`,
    API_HEADERS,
    timeoutMs,
  );
  if (!list.ok) {
    return { ref: null, sha: null, reason: `deployments request answered ${list.reason}` };
  }
  if (!Array.isArray(list.data) || list.data.length === 0) {
    return { ref: null, sha: null, reason: 'no deployment recorded' };
  }

  for (const deployment of list.data) {
    if (!deployment || typeof deployment.id !== 'number') continue;
    if (typeof deployment.environment === 'string' && deployment.environment !== environment) continue;
    const statuses = await requestJson(
      fetchImpl,
      `https://api.github.com/repos/${REPO}/deployments/${deployment.id}/statuses?per_page=100`,
      API_HEADERS,
      timeoutMs,
    );
    if (!statuses.ok) {
      return { ref: null, sha: null, reason: `deployment status request answered ${statuses.reason}` };
    }
    const latestStatus = Array.isArray(statuses.data) ? statuses.data[0]?.state : undefined;
    if (latestStatus !== 'success') continue;
    const sha = typeof deployment.sha === 'string' && deployment.sha ? deployment.sha : null;
    const ref = typeof deployment.ref === 'string' && deployment.ref ? deployment.ref : null;
    if (!sha) return { ref, sha: null, reason: 'successful deployment has no sha' };
    return { ref, sha, reason: null };
  }
  return { ref: null, sha: null, reason: 'no successful deployment recorded' };
}

function compareDeployment(deployment, release) {
  const known = [deployment.ref, deployment.sha ? shortSha(deployment.sha) : null].filter(Boolean).join(' ');
  if (!deployment.sha) {
    return { state: 'unknown', detail: deployment.reason ?? 'deployed revision unknown' };
  }
  if (!release.sha) {
    return { state: 'unknown', detail: `${known} — latest release unknown` };
  }
  if (deployment.sha === release.sha) {
    return {
      state: 'ok',
      detail: `${known} matches latest release ${release.tag} ${shortSha(release.sha)}`,
    };
  }
  return {
    state: 'mismatch',
    detail: `${known} differs from latest release ${release.tag} ${shortSha(release.sha)}`,
  };
}

export function parsePiSmoke(output) {
  const ok = new Map();
  const failures = [];
  for (const raw of String(output ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('ok ')) {
      const rest = line.slice(3);
      const match = /^(web|worker) version (.+)$/.exec(rest);
      if (match) {
        ok.set(`${match[1]} version`, match[2]);
      } else {
        const space = rest.indexOf(' ');
        if (space < 0) ok.set(rest, '');
        else ok.set(rest.slice(0, space), rest.slice(space + 1));
      }
    } else if (line.startsWith('FAIL ')) {
      failures.push(line.slice(5));
    }
  }
  return {
    webVersion: ok.get('web version') ?? null,
    workerVersion: ok.get('worker version') ?? null,
    health: ok.get('health') ?? null,
    notifications: ok.get('notifications') ?? null,
    sync: ok.get('sync') ?? null,
    failures,
    lineCount: ok.size + failures.length,
  };
}

function worstState(...states) {
  if (states.includes('mismatch')) return 'mismatch';
  if (states.includes('unknown')) return 'unknown';
  return 'ok';
}

async function checkPi(piHost, release, runCommand) {
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10',
    piHost,
    'bash',
    PI_SCRIPT,
  ];
  let result;
  try {
    result = await runCommand('ssh', args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      state: 'unknown',
      health: { state: 'unknown', detail: `could not run deploy/pi-smoke.sh: ${message}` },
      versions: { state: 'unknown', web: null, worker: null, detail: 'Pi versions unknown' },
    };
  }
  const code = typeof result?.code === 'number' ? result.code : 1;
  const parsed = parsePiSmoke(result?.stdout);

  if (parsed.lineCount === 0) {
    const stderr = String(result?.stderr ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    const reason = stderr ? `could not run deploy/pi-smoke.sh: ${stderr.slice(0, 200)}` : `could not run deploy/pi-smoke.sh (ssh exit ${code})`;
    return {
      state: 'unknown',
      health: { state: 'unknown', detail: reason },
      versions: { state: 'unknown', web: null, worker: null, detail: 'Pi versions unknown' },
      raw: parsed,
    };
  }

  let health;
  if (parsed.failures.length > 0 || code !== 0) {
    const detail = parsed.failures.length > 0
      ? parsed.failures.join('; ')
      : `deploy/pi-smoke.sh exited ${code}`;
    health = { state: 'mismatch', detail };
  } else if (!parsed.health) {
    health = { state: 'unknown', detail: 'health result missing from deploy/pi-smoke.sh output' };
  } else {
    const checks = [`health ${parsed.health}`];
    if (parsed.notifications) checks.push(`notifications ${parsed.notifications}`);
    if (parsed.sync) checks.push(`sync ${parsed.sync}`);
    health = { state: 'ok', detail: checks.join(', ') };
  }

  let versions;
  if (!parsed.webVersion || !parsed.workerVersion) {
    versions = {
      state: 'unknown',
      web: parsed.webVersion,
      worker: parsed.workerVersion,
      detail: `web ${parsed.webVersion ?? 'unknown'}, worker ${parsed.workerVersion ?? 'unknown'}`,
    };
  } else if (!release.tag) {
    versions = {
      state: 'unknown',
      web: parsed.webVersion,
      worker: parsed.workerVersion,
      detail: `web ${parsed.webVersion}, worker ${parsed.workerVersion} — latest release unknown`,
    };
  } else {
    const same = parsed.webVersion === release.tag && parsed.workerVersion === release.tag;
    versions = {
      state: same ? 'ok' : 'mismatch',
      web: parsed.webVersion,
      worker: parsed.workerVersion,
      detail: same
        ? `web ${parsed.webVersion}, worker ${parsed.workerVersion} match latest release ${release.tag}`
        : `web ${parsed.webVersion}, worker ${parsed.workerVersion} differs from latest release ${release.tag}`,
    };
  }

  return { state: worstState(health.state, versions.state), health, versions, raw: parsed };
}

function readExtensionArtifact(distDir, release, displayPath) {
  const manifestPath = join(distDir, 'manifest.json');
  let raw;
  try {
    raw = readFileSync(manifestPath, 'utf8');
  } catch {
    return {
      state: 'unknown',
      path: manifestPath,
      version: null,
      detail: `no built manifest at ${displayPath}`,
    };
  }
  let version;
  try {
    version = JSON.parse(raw)?.version;
  } catch {
    return {
      state: 'unknown',
      path: manifestPath,
      version: null,
      detail: `${displayPath} is not valid JSON`,
    };
  }
  if (typeof version !== 'string' || !version) {
    return {
      state: 'unknown',
      path: manifestPath,
      version: null,
      detail: `${displayPath} has no version`,
    };
  }
  if (!release.tag) {
    return {
      state: 'unknown',
      path: manifestPath,
      version,
      detail: `${displayPath} version ${version}; latest release unknown`,
    };
  }
  const releaseVersion = release.tag.replace(/^v/, '');
  if (version === releaseVersion) {
    return {
      state: 'ok',
      path: manifestPath,
      version,
      detail: `${displayPath} version ${version} matches latest release ${release.tag}`,
    };
  }
  return {
    state: 'mismatch',
    path: manifestPath,
    version,
    detail: `${displayPath} version ${version} differs from latest release ${release.tag} (expected ${releaseVersion})`,
  };
}

function defaultRunCommand(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' });
        return;
      }
      const code = typeof error.code === 'number' ? error.code : 1;
      resolve({
        code,
        stdout: stdout ?? '',
        stderr: stderr || error.message || '',
      });
    });
  });
}

export async function runReleaseStatus(options = {}) {
  const {
    fetch: fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
    log = (line) => console.log(line),
    runCommand = defaultRunCommand,
    piHost = null,
    checkDemo = false,
    extensionDist = defaultExtensionDist,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;

  const lines = [];
  const emit = (state, label, detail) => {
    const line = `${STATE_LABELS[state]} ${label} — ${detail}`;
    lines.push(line);
    log(line);
  };

  const release = await readRelease(fetchImpl, timeoutMs);

  if (release.defaultBranch.sha) {
    emit('ok', 'release default branch', `${release.defaultBranch.name} ${shortSha(release.defaultBranch.sha)}`);
  } else {
    emit('unknown', 'release default branch', release.defaultBranch.reason ?? 'unknown');
  }
  if (release.latestRelease.tag && release.latestRelease.sha) {
    const published = release.latestRelease.publishedAt ? `, published ${release.latestRelease.publishedAt}` : '';
    emit('ok', 'release latest release', `${release.latestRelease.tag} ${shortSha(release.latestRelease.sha)}${published}`);
  } else if (release.latestRelease.tag) {
    emit('unknown', 'release latest release', `${release.latestRelease.tag} — ${release.latestRelease.reason ?? 'commit unknown'}`);
  } else {
    emit('unknown', 'release latest release', release.latestRelease.reason ?? 'unknown');
  }
  emit(release.comparison.state, 'release default branch vs latest release', release.comparison.detail);

  const ghcr = {};
  for (const target of ['web', 'worker']) {
    const result = await checkGhcrImage(target, release.latestRelease.tag, fetchImpl, timeoutMs);
    ghcr[target] = result;
    emit(result.state, `ghcr ${target}`, result.detail);
  }

  const selectedChecks = checkDemo ? CHECKS : WEBSITE_CHECKS;
  const siteResult = await runSiteWatch({
    fetch: fetchImpl,
    sleep,
    log: () => {},
    timeoutMs,
    checks: selectedChecks,
  });
  const websiteResults = siteResult.results.filter((result) => !DEMO_CHECKS.some((check) => check.url === result.url));
  const demoResults = siteResult.results.filter((result) => DEMO_CHECKS.some((check) => check.url === result.url));
  for (const result of websiteResults) {
    if (result.ok) emit('ok', `website ${result.url}`, result.detail);
    else emit('mismatch', `website ${result.url}`, result.reason);
  }
  const websiteState = websiteResults.length > 0 && websiteResults.every((result) => result.ok) ? 'ok' : 'mismatch';

  let demoState;
  if (!checkDemo) {
    demoState = 'unknown';
    emit('unknown', 'demo', 'not checked; --check-demo requests the demo page and creates one visitor schema');
  } else if (demoResults.length === 0) {
    demoState = 'unknown';
    emit('unknown', 'demo', 'demo check missing');
  } else {
    for (const result of demoResults) {
      if (result.ok) emit('ok', `demo ${result.url}`, result.detail);
      else emit('mismatch', `demo ${result.url}`, result.reason);
    }
    demoState = demoResults.every((result) => result.ok) ? 'ok' : 'mismatch';
  }

  const deployed = {};
  for (const [label, environment] of Object.entries(DEPLOY_ENVIRONMENTS)) {
    const deployment = await readDeployment(environment, fetchImpl, timeoutMs);
    const compared = compareDeployment(deployment, release.latestRelease);
    deployed[label] = { environment, ...deployment, ...compared };
    emit(compared.state, `${label} deployed revision`, compared.detail);
  }

  let pi;
  if (!piHost) {
    pi = {
      state: 'unknown',
      health: { state: 'unknown', detail: 'not checked' },
      versions: { state: 'unknown', web: null, worker: null, detail: 'not checked' },
    };
    emit('unknown', 'pi', 'not checked; pass --pi <ssh-host> to run deploy/pi-smoke.sh read-only');
  } else {
    pi = await checkPi(piHost, release.latestRelease, runCommand);
    emit(pi.health.state, 'pi health', pi.health.detail);
    emit(pi.versions.state, 'pi versions', pi.versions.detail);
  }

  const displayPath = extensionDist === defaultExtensionDist
    ? 'dist/chrome-mv3/manifest.json'
    : join(extensionDist, 'manifest.json');
  const extension = readExtensionArtifact(extensionDist, release.latestRelease, displayPath);
  emit(extension.state, 'extension artifact', extension.detail);

  const states = [
    release.comparison.state,
    ghcr.web.state,
    ghcr.worker.state,
    websiteState,
    demoState,
    deployed.website.state,
    deployed.demo.state,
    pi.state,
    extension.state,
  ];
  const summary = {
    ok: states.filter((state) => state === 'ok').length,
    mismatch: states.filter((state) => state === 'mismatch').length,
    unknown: states.filter((state) => state === 'unknown').length,
  };
  const ok = summary.mismatch === 0;
  return {
    ok,
    exitCode: ok ? 0 : 1,
    lines,
    summary,
    release,
    ghcr,
    website: { state: websiteState, results: websiteResults },
    demo: { state: demoState, results: demoResults, checked: checkDemo },
    deployed,
    pi,
    extension,
  };
}

export function parseArgs(argv) {
  const options = { checkDemo: false, piHost: null, extensionDist: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check-demo') {
      options.checkDemo = true;
      continue;
    }
    if (arg === '--pi') {
      const value = argv[index + 1];
      if (!value || value.startsWith('-') || /\s/.test(value)) {
        return { error: 'Missing or invalid SSH host after --pi.' };
      }
      options.piHost = value;
      index += 1;
      continue;
    }
    if (arg === '--extension-dist') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) return { error: 'Missing directory after --extension-dist.' };
      options.extensionDist = value;
      index += 1;
      continue;
    }
    return { error: `Unknown argument: ${arg}` };
  }
  return options;
}

async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(parsed.error);
    console.error('Usage: node scripts/release-status.mjs [--check-demo] [--pi <ssh-host>] [--extension-dist <dir>]');
    return 2;
  }
  const result = await runReleaseStatus(parsed);
  return result.exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
