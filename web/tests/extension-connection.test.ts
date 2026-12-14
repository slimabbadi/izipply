import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExtensionConnection } from '@/components/extension-connection';
import { BrowserConnected, ExtensionLink } from '@/components/extension-link';
import { canFill } from '@/lib/job-fill';
import { CONNECT_PATH, CONNECTION_COPY } from '@shared/connection-copy';
import type { Status } from '@shared/types';

// The web half of the connection status: the sidebar and Settings row in each state, the passing mentions of the
// extension, and when the job page offers Fill this application. The query behind the row is pinned in data.test.ts.
const now = new Date('2026-12-14T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const row = (lastSync: Date | null, variant: 'side' | 'head' = 'side') =>
  renderToStaticMarkup(createElement(ExtensionConnection, { lastSync, now, variant }));

describe('Browser extension row', () => {
  it('never connected: says so and links to the connect section of Settings', () => {
    const html = row(null);
    expect(html).toContain(CONNECTION_COPY.extension);
    expect(html).toContain(CONNECTION_COPY.never);
    expect(html).toContain('data-link="never"');
    expect(html).toMatch(new RegExp(`<a [^>]*href="${CONNECT_PATH}"[^>]*>${CONNECTION_COPY.connect}</a>`));
  });

  it('synced minutes ago: names how long ago, with no connect link', () => {
    const html = row(ago(2 * MINUTE + 5_000));
    expect(html).toContain('Last sync 2 min ago');
    expect(html).toContain('data-link="recent"');
    expect(html).not.toContain(CONNECTION_COPY.connect);
    expect(html).not.toContain(CONNECTION_COPY.never);
  });

  it('stays recent up to a day, then turns stale and keeps the time', () => {
    expect(row(ago(DAY - MINUTE))).toContain('data-link="recent"');
    const stale = row(ago(3 * DAY));
    expect(stale).toContain('data-link="stale"');
    expect(stale).toContain('Last sync 3 days ago');
    expect(stale).not.toContain(CONNECTION_COPY.connect);
  });

  it('is the same row in the Settings header', () => {
    expect(row(ago(MINUTE), 'head')).toContain('ext-conn-head');
    expect(row(null, 'head')).toContain(CONNECTION_COPY.never);
  });
});

describe('a passing mention of the extension', () => {
  const mention = (connected: boolean) =>
    renderToStaticMarkup(createElement(BrowserConnected, { value: connected }, createElement(ExtensionLink, null, 'in the extension')));

  it('links to the connect section while no browser has synced', () => {
    expect(mention(false)).toBe(`<a class="ext-link" href="${CONNECT_PATH}">in the extension</a>`);
  });

  it('is plain text once a browser has synced, and when no shell says otherwise', () => {
    expect(mention(true)).toBe('in the extension');
    expect(renderToStaticMarkup(createElement(ExtensionLink, null, 'in the extension'))).toBe('in the extension');
  });
});

describe('Fill this application', () => {
  const open: Status[] = ['saved', 'filled', 'applied', 'interviewing', 'offer'];
  const closed: Status[] = ['rejected', 'withdrawn'];

  it.each(open)('is offered for a %s job with a posting address', (status) => {
    expect(canFill({ url: 'https://jobs.acme.test/1', status })).toBe(true);
  });

  it.each(closed)('is not offered for a %s job', (status) => {
    expect(canFill({ url: 'https://jobs.acme.test/1', status })).toBe(false);
  });

  it.each(['', 'javascript:alert(1)', 'acme.test/jobs', 'ftp://acme.test/1'])('is not offered without a web address: %j', (url) => {
    expect(canFill({ url, status: 'saved' })).toBe(false);
  });
});
