#!/usr/bin/env node
// Runs a command while holding one slot of a machine-wide counting semaphore, so checks and e2e
// runs share the machine without composing a serial queue.
//
//   node scripts/heavy-lock.mjs [--check] <command> [arguments...]
//
// Slots are /tmp/izipply-heavy.d/slot-0 … slot-(N-1). Each slot is held with flock when installed,
// or else an atomic mkdir containing the holder's PID with stale-lock recovery when that PID is
// gone. N is IZIPPLY_HEAVY_SLOTS, default max(1, floor(min(cpus/5, freeMemGiB/3))).
// CI runs one job per machine, so there the lock is skipped.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_LOCK_DIR = '/tmp/izipply-heavy.d';
export const WAITING_MESSAGE = 'Waiting for another izipply check or e2e run to finish…';

const RETRY_MS = 200;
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

function lockDir() {
  return process.env.IZIPPLY_HEAVY_LOCK_DIR || DEFAULT_LOCK_DIR;
}

function availableMemBytes() {
  if (process.platform === 'linux') {
    try {
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(readFileSync('/proc/meminfo', 'utf8'));
      if (match) return Number(match[1]) * 1024;
    } catch {
      // Fall back to os.freemem().
    }
  }
  return freemem();
}

function slotCount() {
  const raw = process.env.IZIPPLY_HEAVY_SLOTS;
  if (raw !== undefined && /^[1-9][0-9]*$/.test(raw)) return Number(raw);
  const freeMemGiB = availableMemBytes() / 1024 ** 3;
  return Math.max(1, Math.floor(Math.min(availableParallelism() / 5, freeMemGiB / 3)));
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

function readPid(slot) {
  try {
    return readFileSync(join(slot, 'pid'), 'utf8').trim();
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

/** Whether the mkdir slot at `slot` belongs to no live process (or is not a directory). */
function stale(slot) {
  let stats;
  try {
    stats = lstatSync(slot);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (!stats.isDirectory()) return true;
  const pid = readPid(slot);
  if (pid === undefined) {
    // A holder has just created the directory and is about to write its PID; give it a moment.
    return Date.now() - stats.mtimeMs > MISSING_PID_GRACE_MS;
  }
  return !/^[1-9][0-9]*$/.test(pid) || !alive(Number(pid));
}

/**
 * Removes one stale slot. Only one reaper at a time, and it renames the slot away before deleting
 * it, so a contender that acquires the path right after cannot lose its fresh slot.
 */
function reap(slot) {
  const claim = `${slot}.reap`;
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
    if (!stale(slot)) return false;
    const doomed = `${slot}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
    try {
      renameSync(slot, doomed);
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

function tryAcquireMkdirSlot(slot) {
  for (;;) {
    try {
      mkdirSync(slot);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!stale(slot) || !reap(slot)) return undefined;
      continue;
    }
    try {
      writeFileSync(join(slot, 'pid'), `${process.pid}\n`);
    } catch (error) {
      rmSync(slot, { recursive: true, force: true });
      throw error;
    }
    return () => {
      if (readPid(slot) === String(process.pid)) rmSync(slot, { recursive: true, force: true });
    };
  }
}

/**
 * Takes one free slot with `flock -n`; the helper stays alive holding the lock until its stdin
 * closes. Returns undefined as soon as the slot is already held.
 */
function tryAcquireFlockSlot(flock, slot) {
  return new Promise((resolve) => {
    let helper;
    try {
      helper = spawn(flock, ['-n', slot, 'sh', '-c', 'printf ready; cat >/dev/null'], {
        stdio: ['pipe', 'pipe', 'ignore'],
        detached: process.platform !== 'win32',
      });
    } catch {
      resolve(undefined);
      return;
    }
    helper.stdin.on('error', () => {
      // The helper exited before release finished writing; it already released the slot.
    });
    const exited = new Promise((resolveExit) => {
      helper.once('exit', () => resolveExit());
    });
    let output = '';
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    helper.once('error', () => settle(undefined));
    helper.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (settled || !output.includes('ready')) return;
      settle({
        release: async () => {
          try {
            helper.stdin.end();
          } catch {
            // The helper already exited.
          }
          const timeout = setTimeout(() => {
            try {
              if (helper.pid) process.kill(-helper.pid, 'SIGTERM');
            } catch {
              // The helper already exited.
            }
          }, 5000);
          await exited;
          clearTimeout(timeout);
        },
      });
    });
    helper.once('exit', () => settle(undefined));
  });
}

async function acquireSlot(dir, count, announceWait) {
  const flock = findFlock();
  const paths = Array.from({ length: count }, (_, index) => join(dir, `slot-${index}`));
  let announced = false;
  for (;;) {
    if (state.signal) throw new Interrupted(state.signal);
    for (const path of paths) {
      if (state.signal) throw new Interrupted(state.signal);
      if (flock) {
        const held = await tryAcquireFlockSlot(flock, path);
        if (held) {
          if (state.signal) {
            await held.release();
            throw new Interrupted(state.signal);
          }
          return held.release;
        }
      } else {
        const release = tryAcquireMkdirSlot(path);
        if (release) return release;
      }
    }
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
  const check = process.argv[2] === '--check';
  const [command, ...args] = process.argv.slice(check ? 3 : 2);
  if (!command) {
    console.error('Usage: node scripts/heavy-lock.mjs [--check] <command> [arguments...]');
    process.exitCode = 2;
    return;
  }
  let release = async () => {};
  try {
    const ci = Boolean(process.env.CI) && process.env.CI !== 'false';
    if (!ci) {
      const dir = lockDir();
      mkdirSync(dir, { recursive: true });
      const start = performance.now();
      let waited = false;
      release = await acquireSlot(dir, check ? 1 : slotCount(), () => {
        waited = true;
        console.log(WAITING_MESSAGE);
      });
      const waitMs = waited ? Math.round(performance.now() - start) : 0;
      if (waited) console.log(`izipply lock wait: ${waitMs} ms`);
      const metrics = process.env.ORCH_METRICS_DIR;
      if (metrics) {
        try {
          writeFileSync(join(metrics, `${randomUUID()}.wait-ms`), String(waitMs), { flag: 'wx' });
        } catch (error) {
          console.warn('Could not record lock timing:', error.message);
        }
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
