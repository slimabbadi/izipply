import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CONNECTION_CONNECT, CONNECTION_NEVER, CONNECTION_UNREACHABLE, FILL_COPY, browserLink, timeSince } from '../src/lib/vocab';
import { DOWN, UNREACHABLE, syncPill } from '../src/lib/sync-status';
import type { SyncStatus } from '../src/lib/sync-status';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}) } } } }));

import { SyncPill } from '../src/ui/SyncPill';

const on = (patch: Partial<SyncStatus> = {}) => ({ enabled: true, pending: 0, error: undefined, ...patch });

describe('sync pill states', () => {
  it.each([
    ['off, sync not set up', { enabled: false }, 'off', 'Off'],
    ['off, even with changes queued', { enabled: false, pending: 3 }, 'off', 'Off'],
    ['connected and nothing queued', {}, 'connected', 'Connected'],
    ['changes waiting', { pending: 4 }, 'waiting', '4 waiting'],
    ['server out of reach', { error: UNREACHABLE }, 'unreachable', 'Can’t reach server'],
    ['server down', { error: DOWN }, 'unreachable', 'Can’t reach server'],
    ['out of reach beats the changes waiting on it', { error: UNREACHABLE, pending: 2 }, 'unreachable', 'Can’t reach server'],
    ['a refused token never reads as connected', { error: 'The server refused this token.' }, 'problem', 'Sync problem'],
    ['a refused token with changes waiting', { error: 'The server refused this token.', pending: 2 }, 'problem', 'Sync problem'],
  ] as const)('%s', (_name, patch, state, label) => {
    expect(syncPill(on(patch))).toEqual({ state, label });
  });
});

describe('SyncPill', () => {
  const status = (patch: Partial<SyncStatus> = {}): SyncStatus => ({ url: 'https://jobs.example.com', pendingIds: [], ...on(patch) });

  it('is a link, a button or plain text, and carries the state', () => {
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status(), href: '#settings' })))
      .toMatch(/^<a [^>]*href="#settings"[^>]*data-state="connected"[^>]*>Connected<\/a>$|^<a [^>]*data-state="connected"[^>]*href="#settings"[^>]*>Connected<\/a>$/);
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status(), onClick: () => {} }))).toMatch(/^<button [^>]*type="button"/);
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status({ enabled: false }) }))).toMatch(/^<span [^>]*data-state="off"[^>]*>Off<\/span>$/);
  });

  it('puts the time of the last sync in the hover text, not in the words', () => {
    const html = renderToStaticMarkup(createElement(SyncPill, { status: status({ lastSync: Date.now() - 2 * 60_000 - 5_000 }) }));
    expect(html).toContain('title="Last sync 2 min ago"');
    expect(html).toContain('>Connected<');
  });

  it('names the state for screen readers, and says a link or button opens sync settings', () => {
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status(), href: '#settings' })))
      .toContain('aria-label="Sync: Connected. Open sync settings"');
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status({ enabled: false }), onClick: () => {} })))
      .toContain('aria-label="Sync: Off. Open sync settings"');
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status({ pending: 1 }), href: '#settings' })))
      .toContain('aria-label="Sync: 1 waiting. Open sync settings"');
    expect(renderToStaticMarkup(createElement(SyncPill, { status: status({ enabled: false }) })))
      .toContain('aria-label="Sync: Off"');
  });

  it('uses a fixed status colour, never the accent, for changes waiting', () => {
    const css = readFileSync(join(__dirname, '..', 'src/ui/sync-pill.css'), 'utf8');
    expect(css).toContain(".sync-pill[data-state='waiting'] { --dot: var(--s-applied); }");
  });
});

describe('time since', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  it.each([
    [0, 'just now'], [59_000, 'just now'], [60_000, '1 min ago'], [59 * 60_000, '59 min ago'], [3_600_000, '1 h ago'],
    [23 * 3_600_000, '23 h ago'], [86_400_000, '1 day ago'], [5 * 86_400_000, '5 days ago'], [-5_000, 'just now'],
  ])('%i ms ago reads %s', (elapsed, text) => {
    expect(timeSince(now - elapsed, now)).toBe(text);
  });

  it('judges the web row from the last sync alone', () => {
    expect(browserLink(null, now)).toBe('never');
    expect(browserLink(undefined, now)).toBe('never');
    expect(browserLink(now - 86_400_000, now)).toBe('recent');
    expect(browserLink(now - 86_400_000 - 1, now)).toBe('stale');
  });
});

// The same words on both sides: the strings live in one module and nowhere else, so one half can't drift from the other.
describe('connection copy is typed once', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (['node_modules', '.next', '.wxt', 'tests', 'drizzle'].includes(name)) return [];
      return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css)$/.test(name) ? [path] : [];
    });
  const sources = [...files('src'), ...files('web/app'), ...files('web/components'), ...files('web/lib')]
    .filter((path) => !path.endsWith('vocab.ts'));

  it.each([
    CONNECTION_NEVER, CONNECTION_UNREACHABLE, CONNECTION_CONNECT, 'Last sync ',
    FILL_COPY.button, FILL_COPY.hint,
  ])('%s appears only in the shared module', (text) => {
    expect(sources.filter((path) => readFileSync(path, 'utf8').includes(text))).toEqual([]);
  });
});
