// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { JobBasics } from '@/components/job-basics';
import { jobBasics } from '@/lib/job-basics';
import { mount } from './fixtures/dom';

describe('job basics', () => {
  it('shows a saved job without inventing an applied date, and keeps a long name whole in its title', async () => {
    const company = 'A Very Long Company Name That Keeps Going And Going And Going';
    const basics = jobBasics({ company, title: 'Staff Engineer', status: 'saved', appliedAt: null });
    expect(basics).toEqual({ company, title: 'Staff Engineer', status: 'saved', applied: null, reply: null });

    const { container, unmount } = await mount(createElement(JobBasics, basics));
    const root = container.querySelector('[data-job-basics]')!;
    expect(root.textContent).toContain(`${company}, Staff Engineer`);
    expect(root.querySelector('.status')!.textContent).toBe('Saved');
    expect(root.textContent).not.toContain('Applied');
    expect(root.querySelector('.job-basics-name')!.getAttribute('title')).toBe(`${company}, Staff Engineer`);
    await unmount();
  });

  it('shows the applied day and last reply when the job has them', async () => {
    const now = new Date('2026-12-14T10:00:00Z');
    const basics = jobBasics({
      company: 'Acme', title: 'Engineer', status: 'applied',
      appliedAt: new Date('2026-11-12T10:00:00Z'),
      lastReplyAt: new Date('2026-12-01T09:00:00Z'),
    }, now);
    expect(basics).toEqual({
      company: 'Acme', title: 'Engineer', status: 'applied',
      applied: 'Applied 12 Nov · 4 weeks ago', reply: 'Last reply 13 days ago',
    });
    const { container, unmount } = await mount(createElement(JobBasics, basics));
    expect(container.querySelector('[data-job-basics]')!.textContent)
      .toBe('Acme, EngineerAppliedApplied 12 Nov · 4 weeks agoLast reply 13 days ago');
    await unmount();
  });

  it('shows a no-response closure as the neutral status chip instead of Applied', async () => {
    const basics = jobBasics({
      company: 'Acme', title: 'Engineer', status: 'applied',
      appliedAt: new Date('2026-11-12T10:00:00Z'), noResponseAt: new Date('2026-12-01T10:00:00Z'),
    });
    expect(basics).toMatchObject({ company: 'Acme', title: 'Engineer', status: 'applied', noResponse: true });
    const { container, unmount } = await mount(createElement(JobBasics, basics));
    const chip = container.querySelector('.status')!;
    expect(chip.textContent).toBe('No response');
    expect(chip.getAttribute('style')).toContain('--s');
    expect(chip.className).not.toContain('s-applied');
    await unmount();
  });

  it('renders nothing when no fact about the job is known', async () => {
    const { container, unmount } = await mount(createElement(JobBasics, { company: '', title: '' }));
    expect(container.querySelector('[data-job-basics]')).toBeNull();
    await unmount();
  });
});
