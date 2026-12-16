// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DemoApp } from '@/app/(site)/[locale]/demo-app';
import type { WaitlistLocale } from '@/lib/waitlist';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement;

async function mount(locale: WaitlistLocale = 'en', variant: 'hero' | 'page' = 'hero') {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(createElement(DemoApp, { locale, variant })));
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function click(element: Element) {
  await act(async () => { (element as HTMLElement).click(); });
}

function buttons(scope: ParentNode = host): HTMLButtonElement[] {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')];
}

function button(name: string, scope: ParentNode = host): HTMLButtonElement {
  const found = buttons(scope).find((item) => item.textContent?.trim() === name);
  if (!found) throw new Error(`No button named ${name}`);
  return found;
}

function navButton(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll<HTMLButtonElement>('.lp-today-nav-btn')].find((item) => item.textContent?.includes(label));
  if (!found) throw new Error(`No nav button for ${label}`);
  return found;
}

const countIn = (selector: string) => host.querySelector(selector)!.textContent!.trim();
const replyCount = () => countIn('.lp-replies .iz-card-title .iz-count');
const navCount = () => countIn('.lp-today-nav-btn .iz-count');
const live = () => host.querySelector('[role="status"]')!.textContent;
const title = () => countIn('.lp-today-title');
const meta = () => countIn('.lp-today-meta');

function replyRow(company: string): HTMLElement {
  const row = [...host.querySelectorAll<HTMLElement>('.lp-reply-list li')].find((item) => item.textContent?.includes(company));
  if (!row) throw new Error(`No reply row for ${company}`);
  return row;
}

function column(status: string) {
  return host.querySelector<HTMLElement>(`.lp-column[data-status="${status}"]`)!;
}

async function setInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the interactive demo', () => {
  it('starts on the Home view with real buttons and a polite live region', async () => {
    await mount();
    expect(title()).toBe('Home');
    expect(meta()).toBe('3 things need you');
    expect(navButton('Home').getAttribute('aria-current')).toBe('page');
    expect(navButton('Jobs').getAttribute('aria-current')).toBeNull();
    expect(navCount()).toBe('3');
    expect(replyCount()).toBe('2');
    expect(replyRow('Nordlicht Software')).toBeTruthy();
    expect(replyRow('Kranich Logistik')).toBeTruthy();
    expect(buttons().every((item) => item.type !== 'submit' || item.form !== null)).toBe(true);
    expect(button('Reset demo').getAttribute('type')).toBe('button');
    expect(button('Add job').getAttribute('type')).toBe('button');
    expect(host.querySelector('[role="status"]')!.getAttribute('aria-live')).toBe('polite');
    expect(live()).toBe('');
  });

  it('navigates between Home, Jobs, Analytics and Settings with aria-current', async () => {
    await mount();
    for (const [label, expected] of [['Jobs', 'Jobs'], ['Analytics', 'Analytics'], ['Settings', 'Settings'], ['Home', 'Home']] as const) {
      await click(navButton(label));
      expect(navButton(label).getAttribute('aria-current')).toBe('page');
      expect(host.querySelectorAll('.lp-today-nav-btn[aria-current]')).toHaveLength(1);
      if (expected === 'Jobs') expect(title()).toBe('Jobs');
      if (expected === 'Analytics') expect(host.querySelector('.lp-analytics')).toBeTruthy();
      if (expected === 'Settings') expect(title()).toBe('Settings');
      if (expected === 'Home') expect(title()).toBe('Home');
    }
  });

  it('Accept files a reply, drops both counts and moves its job on the Jobs view', async () => {
    await mount();
    await click(button('Accept', replyRow('Kranich Logistik')));
    expect(host.querySelector('.lp-reply-list')!.textContent).not.toContain('Kranich Logistik');
    expect(replyCount()).toBe('1');
    expect(navCount()).toBe('2');
    expect(meta()).toBe('2 things need you');
    expect(live()).toBe('Filed under Kranich Logistik');

    await click(navButton('Jobs'));
    expect(column('rejected').textContent).toContain('Kranich Logistik');
    expect(column('rejected').textContent).toContain('Feldmark Verlag');
    expect(column('applied').textContent).not.toContain('Kranich Logistik');
    expect(column('applied').textContent).toContain('Nordlicht Software');

    await click(navButton('Home'));
    await click(button('Accept', replyRow('Nordlicht Software')));
    expect(replyCount()).toBe('0');
    expect(navCount()).toBe('1');
    expect(meta()).toBe('1 thing needs you');
    expect(host.querySelector('.lp-demo-empty')!.textContent).toBe('All caught up.');
    expect(live()).toBe('Filed under Nordlicht Software');

    await click(navButton('Jobs'));
    expect(column('interviewing').textContent).toContain('Nordlicht Software');
    expect(column('applied').textContent).not.toContain('Nordlicht Software');
  });

  it('Ignore removes the row without moving the job', async () => {
    await mount();
    await click(button('Ignore', replyRow('Nordlicht Software')));
    expect(host.querySelector('.lp-reply-list')!.textContent).not.toContain('Nordlicht Software');
    expect(replyCount()).toBe('1');
    expect(navCount()).toBe('2');
    expect(live()).toBe('Ignored Nordlicht Software');

    await click(navButton('Jobs'));
    expect(column('applied').textContent).toContain('Nordlicht Software');
    expect(column('interviewing').textContent).not.toContain('Nordlicht Software');
  });

  it('Add job opens an inline form, adds a job to the Jobs view, and Reset restores the start', async () => {
    await mount();
    await click(button('Add job'));
    const form = host.querySelector<HTMLFormElement>('form.lp-demo-add')!;
    expect(form).toBeTruthy();
    expect(form.getAttribute('action')).toBeNull();
    const company = form.querySelector<HTMLInputElement>('input[name="company"]')!;
    const role = form.querySelector<HTMLInputElement>('input[name="title"]')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);

    await setInput(company, 'Beispiel GmbH');
    await setInput(role, 'Frontend Developer');
    expect(submit.disabled).toBe(false);
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

    expect(host.querySelector('form.lp-demo-add')).toBeNull();
    expect(navButton('Jobs').getAttribute('aria-current')).toBe('page');
    expect(live()).toBe('Added Frontend Developer at Beispiel GmbH');
    expect(column('filled').textContent).toContain('Beispiel GmbH');
    expect(column('filled').textContent).toContain('Frontend Developer');
    expect(column('filled').textContent).toContain('Just added');
    expect(column('filled').textContent).toContain('Lindenberg Bank');

    await click(button('Reset demo'));
    expect(navButton('Home').getAttribute('aria-current')).toBe('page');
    expect(title()).toBe('Home');
    expect(replyCount()).toBe('2');
    expect(navCount()).toBe('3');
    expect(meta()).toBe('3 things need you');
    expect(live()).toBe('Demo reset');

    await click(button('Add job'));
    expect(host.querySelector<HTMLInputElement>('input[name="company"]')!.value).toBe('');
    await click(button('Cancel'));
    expect(host.querySelector('form.lp-demo-add')).toBeNull();

    await click(navButton('Jobs'));
    expect(column('filled').textContent).not.toContain('Beispiel GmbH');
    expect(column('applied').textContent).toContain('Nordlicht Software');
  });

  it('translates the German component and its announcements', async () => {
    await mount('de');
    expect(title()).toBe('Start');
    expect(navButton('Start').getAttribute('aria-current')).toBe('page');
    expect(meta()).toBe('3 Dinge warten auf dich');
    await click(button('Übernehmen', replyRow('Kranich Logistik')));
    expect(live()).toBe('Abgelegt unter Kranich Logistik');
    expect(meta()).toBe('2 Dinge warten auf dich');
    await click(navButton('Jobs'));
    expect(column('rejected').textContent).toContain('Kranich Logistik');
    expect(column('rejected').textContent).toContain('Feldmark Verlag');
  });

  it('imports no server action or server code in its client module graph', () => {
    const start = resolve(__dirname, '../app/(site)/[locale]/demo-app.tsx');
    const visited = new Set<string>();
    const sources: string[] = [];
    const walk = (file: string) => {
      if (visited.has(file)) return;
      visited.add(file);
      const source = readFileSync(file, 'utf8');
      sources.push(source);
      for (const match of source.matchAll(/^import\s+(type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/gm)) {
        if (match[1]) continue;
        const specifier = match[2]!;
        expect(specifier, `${file} imports server code`).not.toMatch(/actions|server|api|@\/lib\//);
        if (!specifier.startsWith('.')) {
          expect(['react', '@shared-ui/brand'], `${file} imports ${specifier}`).toContain(specifier);
          continue;
        }
        const base = resolve(dirname(file), specifier);
        walk([`${base}.tsx`, `${base}.ts`, base].find((candidate) => {
          try {
            readFileSync(candidate);
            return true;
          } catch {
            return false;
          }
        })!);
      }
    };
    walk(start);
    expect([...visited].map((file) => file.split('/').pop()).sort()).toEqual(['demo-app.tsx', 'demo-parts.tsx', 'demo.ts']);
    const all = sources.join('\n');
    expect(all).not.toMatch(/\buseActionState\b|\bformAction\b|['"]use server['"]/);
  });

  it('makes no network request and writes no storage for any fake action', async () => {
    const fetchSpy = vi.fn();
    const beaconSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    Object.defineProperty(navigator, 'sendBeacon', { value: beaconSpy, configurable: true });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');

    await mount();
    await click(navButton('Jobs'));
    await click(navButton('Analytics'));
    await click(navButton('Settings'));
    await click(navButton('Home'));
    await click(button('Accept', replyRow('Kranich Logistik')));
    await click(button('Ignore', replyRow('Nordlicht Software')));
    await click(button('Add job'));
    const form = host.querySelector<HTMLFormElement>('form.lp-demo-add')!;
    await setInput(form.querySelector<HTMLInputElement>('input[name="company"]')!, 'Beispiel GmbH');
    await setInput(form.querySelector<HTMLInputElement>('input[name="title"]')!, 'Frontend Developer');
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await click(navButton('Settings'));
    await click(button('Reset demo'));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
  });
});
