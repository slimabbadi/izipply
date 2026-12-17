import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrowserConnected } from '@/components/extension-link';
import { StartGuide } from '@/components/start-guide';
import { CONNECT_PATH } from '@shared/vocab';
import { settingsTabHref } from '@/lib/settings-tabs';

const render = (connected: boolean) => renderToStaticMarkup(
  createElement(BrowserConnected, { value: connected }, createElement(StartGuide)),
);

describe('empty job list guide', () => {
  it('names the three next actions with clear links', () => {
    const html = render(false);
    expect(html).toContain('class="empty start-guide"');
    expect(html).toContain('id="start-guide-h"');
    expect(html).toContain('>Get started</h2>');
    expect(html.match(/class="start-action"/g)).toHaveLength(3);
    expect(html).toContain('<a class="btn primary" href="/jobs/new">');
    expect(html).toContain('>Add job</a>');
    expect(html).toContain(`<a class="btn" href="${CONNECT_PATH}">Connect extension</a>`);
    expect(html).toContain(`href="${settingsTabHref('data')}#import-h"`);
    expect(html).toContain('>Import</a>');
  });

  it('marks the extension action connected instead of offering the same link again', () => {
    const html = render(true);
    expect(html).toContain('<span class="hint">Extension connected</span>');
    expect(html).not.toContain('Connect extension');
    expect(html).not.toContain(CONNECT_PATH);
    expect(html).toContain('href="/jobs/new"');
    expect(html).toContain(`href="${settingsTabHref('data')}#import-h"`);
  });
});
