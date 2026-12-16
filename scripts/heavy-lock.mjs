#!/usr/bin/env node
// Runs a command while holding the machine-wide heavy-run lock, so two izipply e2e or check runs
// on one machine wait for each other instead of colliding.
//
//   node scripts/heavy-lock.mjs <command> [arguments...]
//
// Uses flock when installed, on the same /tmp/izipply-heavy.lock path as a hand-wrapped
// `flock /tmp/izipply-heavy.lock <command>`. Without flock it falls back to an atomic mkdir lock
// at that path holding the owner's PID, recovering the lock when that process is gone.
// CI runs one job per machine, so there the lock is skipped.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_LOCK_PATH = '/tmp/izipply-heavy.lock';
export const WAITING_MESSAGE = 'Waiting for another izipply e2e run to finish…';

const RETRY_MS = 100;
const MISSING_PID_GRACE_MS = 2000;
const SIGNAL_CODES = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };
const state = { child: undefined, signal: undefined };

class Interrupted extends Error {
  constructor(signal) {
    super(`interrupted by ${signal}`);
    this.signal = signal;
  }
}

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

function lockPath() {
  return process.env.JOBFILL_HEAVY_LOCK_PATH || DEFAULT_LOCK_PATH;
}

function findFlock() {
  for (const dir of (process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, 'flock');
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this PATH directory; keep looking.
    }
  }
  return undefined;
}

function readPid(path) {
  try {
    return readFileSync(join(path, 'pid'), 'utf8').trim();
  } catch {
    return undefined;
  }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Whether the mkdir lock at `path` belongs to no live process (or is not a directory). */
function stale(path) {
  let stats;
  try {
    stats = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (!stats.isDirectory()) return true;
  const pid = readPid(path);
  if (pid === undefined) {
    // A holder has just created the directory and is about to write its PID; give it a moment.
    return Date.now() - stats.mtimeMs > MISSING_PID_GRACE_MS;
  }
  return !/^[1-9][0-9]*$/.test(pid) || !alive(Number(pid));
}

/**
 * Removes the stale lock. Only one reaper at a time, and it renames the lock away before deleting
 * it, so a contender that acquires the path right after cannot lose its fresh lock.
 */
function reap(path) {
  const claim = `${path}.reap`;
  try {
    mkdirSync(claim);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    try {
      // A reaper that died mid-way leaves its claim behind; clear it once it is old.
      if (Date.now() - lstatSync(claim).mtimeMs > MISSING_PID_GRACE_MS) rmSync(claim, { recursive: true, force: true });
    } catch {
      // Another contender already cleared the claim.
    }
    return false;
  }
  try {
    if (!stale(path)) return false;
    const doomed = `${path}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
    try {
      renameSync(path, doomed);
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      throw error;
    }
    rmSync(doomed, { recursive: true, force: true });
    return true;
  } finally {
    rmSync(claim, { recursive: true, force: true });
  }
}

async function acquireMkdir(path, announceWait) {
  let announced = false;
  for (;;) {
    if (state.signal) throw new Interrupted(state.signal);
    try {
      mkdirSync(path);
      try {
        writeFileSync(join(path, 'pid'), `${process.pid}\n`);
      } catch (error) {
        rmSync(path, { recursive: true, force: true });
        throw error;
      }
      return () => {
        if (readPid(path) === String(process.pid)) rmSync(path, { recursive: true, force: true });
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (stale(path) && reap(path)) continue;
    if (!announced) {
      announceWait();
      announced = true;
    }
    await wait(RETRY_MS);
  }
}

/** Runs `command` as its own process group so a signal reaches its children too. */
function run(command, args) {
  return new Promise((resolve) => {
    if (state.signal) {
      resolve(128 + (SIGNAL_CODES[state.signal] ?? 0));
      return;
    }
    let child;
    try {
      child = spawn(command, args, { stdio: 'inherit', detached: process.platform !== 'win32' });
    } catch (error) {
      console.error(`Could not run ${command}: ${error.message}`);
      resolve(127);
      return;
    }
    state.child = child;
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      state.child = undefined;
      resolve(code);
    };
    child.once('error', (error) => {
      console.error(`Could not run ${command}: ${error.message}`);
      finish(error.code === 'ENOENT' ? 127 : 1);
    });
    child.once('exit', (code, signal) => {
      finish(code ?? (signal ? 128 + (SIGNAL_CODES[signal] ?? 0) : 1));
    });
  });
}

function forwardSignal(signal) {
  if (state.signal) return;
  state.signal = signal;
  const child = state.child;
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    // The command group already exited.
  }
}

async function main() {
  const [first, ...rest] = process.argv.slice(2);
  if (!first) {
    console.error('Usage: node scripts/heavy-lock.mjs <command> [arguments...]');
    process.exitCode = 2;
    return;
  }
  let command = first;
  let args = rest;
  let release = async () => {};
  try {
    const ci = Boolean(process.env.CI) && process.env.CI !== 'false';
    if (!ci) {
      const path = lockPath();
      const announceWait = () => console.log(WAITING_MESSAGE);
      const flock = findFlock();
      if (flock) {
        if (spawnSync(flock, ['-n', path, 'sh', '-c', 'exit 0'], { stdio: 'ignore' }).status !== 0) announceWait();
        command = flock;
        args = [path, first, ...rest];
      } else {
        release = await acquireMkdir(path, announceWait);
      }
    }
    if (state.signal) throw new Interrupted(state.signal);
    process.exitCode = await run(command, args);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    process.exitCode = 128 + (SIGNAL_CODES[error.signal] ?? 0);
  } finally {
    await release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => forwardSignal(signal));
  }
  main().then(undefined, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
