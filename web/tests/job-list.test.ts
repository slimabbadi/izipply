// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Selection } from '@shared-ui/useSelection';
import { JobList } from '@/components/job-list';
import type { ListJob } from '@/components/job-list';
import { mount } from './fixtures/dom';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/actions', () => ({ addFoundAction: vi.fn(), ignoreFoundAction: vi.fn() }));

const css = readFileSync('app/globals.css', 'utf8');
const job = (over: Partial<ListJob> = {}): ListJob => ({
  id: 'job-1',
  company: 'Alpine Eagle',
  title: 'Full Stack Engineer',
  location: 'Berlin',
  source: 'personio',
  status: 'applied' as const,
  hasReplies: false,
  when: '2 days ago',
  quiet: false,
  appliedWhen: '3 days ago',
  activityWhen: 'Yesterday',
  ...over,
});
const selection = {
  ids: [],
  count: 0,
  has: () => false,
  toggle: vi.fn(),
  set: vi.fn(),
  selectAll: vi.fn(),
  clear: vi.fn(),
  onKeyDown: vi.fn(),
} as unknown as Selection;

let mounted: Awaited<ReturnType<typeof mount>>[] = [];
afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const render = async (jobs = [job()]) => {
  const view = await mount(createElement(JobList, {
    jobs,
    withdrawnOpen: false,
    canFold: true,
    onFold: vi.fn(),
    onChange: vi.fn(),
    query: '',
    picks: selection,
  }));
  mounted.push(view);
  return view.container;
};

describe('the jobs list layout', () => {
  it('keeps role on the first line and gives location its own column', async () => {
    const container = await render();
    expect([...container.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      '', 'Company', 'Role', 'Location', 'Status', 'Applied', 'Last activity', 'Source',
    ]);
    const role = container.querySelector('tbody .col-role')!;
    expect(role.firstChild?.textContent).toBe('Full Stack Engineer');
    expect(container.querySelector('tbody .col-location')!.textContent).toBe('Berlin');
    // Narrower layouts still have the place under the role and in the company cell on phones.
    expect(role.querySelector('.row-place')!.textContent).toBe('Berlin');
    expect(container.querySelector('.col-company .row-place-mobile')!.textContent).toBe('Berlin');
  });

  it('drops the location column before the role column and restores the place under the role', () => {
    const blocks = (width: number) => [...css.matchAll(new RegExp(`@media \\(max-width: ${width}px\\)\\s*\\{([\\s\\S]*?)\\n\\}`, 'g'))]
      .map((match) => match[1] ?? '');
    const narrow = blocks(1100).find((block) => block.includes('.col-location')) ?? '';
    expect(narrow).toMatch(/\.job-table \.col-source,\s*\.job-table \.col-location\s*\{\s*display:\s*none;/);
    expect(narrow).toMatch(/\.job-table \.col-role \.row-place\s*\{\s*display:\s*block;/);
    const phone = blocks(760).find((block) => block.includes('.job-table .col-location')) ?? '';
    expect(phone).toMatch(/\.job-table \.col-role,\s*\.job-table \.col-applied,\s*\.job-table \.col-activity,\s*\.job-table \.col-location\s*\{\s*display:\s*none;/);
  });
});
