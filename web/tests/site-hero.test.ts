// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardTour, HeroPreview, LandingDemo, SidePanelExample, TOUR_STEP_MS } from '@/app/(site)/[locale]/landing-demo';
import { LANDING } from '@/app/(site)/[locale]/landing-copy';
import { AgentSuggestions, INSTALL_COMMANDS, InstallGuide, SendToComputer, Story } from '@/app/(site)/[locale]/landing-widgets';
import { SiteMotion } from '@/app/(site)/[locale]/motion';
import { buttons, click, mount } from './fixtures/dom';

vi.mock('next/navigation', () => ({ usePathname: () => '/en' }));

/** Every IntersectionObserver the page makes, so a test can say what is on screen. */
let observers: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];
let reducedMotion = false;
let oneColumn = false;
let fetchSpy: ReturnType<typeof vi.fn>;
let beaconSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  observers = [];
  reducedMotion = false;
  oneColumn = false;
  vi.stubGlobal('IntersectionObserver', class {
    entry: { callback: IntersectionObserverCallback; targets: Element[] };
    constructor(callback: IntersectionObserverCallback) {
      this.entry = { callback, targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) { this.entry.targets.push(target); }
    disconnect() { this.entry.targets = []; }
    unobserve() {}
    takeRecords() { return []; }
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (media: string) => ({ matches: (reducedMotion && media.includes('reduce')) || (oneColumn && media.includes('max-width: 900px')), media, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  Element.prototype.scrollIntoView = vi.fn();
  fetchSpy = vi.fn();
  beaconSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  Object.defineProperty(navigator, 'sendBeacon', { value: beaconSpy, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Reports `target` (or everything observed) as on screen. */
async function show(target?: Element) {
  await act(async () => {
    for (const { callback, targets } of observers) {
      for (const node of targets.filter((t) => !target || t === target)) {
        callback([{ isIntersecting: true, intersectionRatio: 1, target: node } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      }
    }
  });
}

const button = (scope: ParentNode, text: string) => {
  const found = buttons(scope).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`No button "${text}" in: ${buttons(scope).map((b) => b.textContent?.trim()).join(', ')}`);
  return found;
};
const text = (scope: ParentNode, selector: string) => scope.querySelector(selector)?.textContent?.trim();
const columns = (scope: ParentNode) =>
  Object.fromEntries([...scope.querySelectorAll('.ln-column')].map((column) => [
    column.querySelector('h3')!.textContent,
    [...column.querySelectorAll('.ln-job-info strong')].map((name) => name.textContent),
  ]));

const demo = (locale: 'en' | 'de' = 'en') => mount(createElement(LandingDemo, {
  copy: LANDING[locale],
  children: createElement(Fragment, null,
    createElement(HeroPreview),
    createElement(DashboardTour),
    createElement(SidePanelExample),
  ),
}));

describe('the landing dashboard demo', () => {
  it('confirms a reply in the tour, updates the hero picture and the board, and Undo puts everything back', async () => {
    const { container } = await demo();
    const stats = () => [...container.querySelectorAll('.ln-preview-stats b')].map((b) => b.textContent);
    expect(stats()).toEqual(['8', '3', '1', '5']);

    await click(button(container, 'Mark as interviewing'));
    expect(text(container, '.ln-count')).toBe('1');
    expect(text(container, '.ln-preview-title em')).toBe('1');
    expect(stats()).toEqual(['7', '4', '1', '5']);
    expect(text(container, '.ln-reply-notice')).toBe('Moved to Interviewing');
    expect(document.activeElement?.textContent).toBe('Undo');

    await click(button(container, 'Applications'));
    expect(columns(container)).toEqual({
      Applied: ['Kranich Logistik', 'Fjord Studio'],
      Interviewing: ['Nordlicht Software', 'Kestrel Health'],
      Rejected: ['Solstice Labs'],
    });

    await click(button(container, 'Overview'));
    await click(button(container, 'Undo'));
    expect(stats()).toEqual(['8', '3', '1', '5']);
    expect(document.activeElement?.textContent).toBe('Mark as interviewing');
    await click(button(container, 'Applications'));
    expect(columns(container)).toEqual({
      Applied: ['Nordlicht Software', 'Kranich Logistik', 'Fjord Studio'],
      Interviewing: ['Kestrel Health'],
      Rejected: ['Solstice Labs'],
    });
  });

  it('ignores a reply without moving its job or changing the counts', async () => {
    const { container } = await demo();
    const second = container.querySelectorAll('.ln-reply')[1]!;
    await click(button(second, 'Ignore'));
    expect(text(container, '.ln-count')).toBe('1');
    expect(text(second, '.ln-reply-notice')).toBe('Reply ignored');
    expect(container.querySelectorAll('.ln-preview-change')[1]!.textContent).toBe('Ignored');
    expect([...container.querySelectorAll('.ln-preview-stats b')].map((b) => b.textContent)).toEqual(['8', '3', '1', '5']);
    await click(button(container, 'Applications'));
    expect(columns(container).Rejected).toEqual(['Solstice Labs']);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
  });

  it('turns to the next view only while it is on screen, and stops for good once the visitor picks one', async () => {
    vi.useFakeTimers();
    const { container } = await demo();
    const pressed = () => text(container, '.ln-tour-tabs button[aria-pressed="true"]');

    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS * 2); });
    expect(pressed(), 'off screen, the tour waits').toBe('Overview');

    await show(container.querySelector('.ln-views')!);
    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS); });
    expect(pressed()).toBe('Replies');

    await click(button(container, 'Calendar'));
    expect(text(container, '.ln-tour-toggle')).toContain('Play tour');
    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS * 3); });
    expect(pressed()).toBe('Calendar');
  });

  it('never turns on its own under reduced motion', async () => {
    reducedMotion = true;
    vi.useFakeTimers();
    const { container } = await demo();
    await show(container.querySelector('.ln-views')!);
    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS * 3); });
    expect(text(container, '.ln-tour-tabs button[aria-pressed="true"]')).toBe('Overview');
    expect(text(container, '.ln-tour-toggle')).toContain('Play tour');
  });

  it('never turns on its own in one column, where a turn would move the page, but plays when asked', async () => {
    oneColumn = true;
    vi.useFakeTimers();
    const { container } = await demo();
    const pressed = () => text(container, '.ln-tour-tabs button[aria-pressed="true"]');
    await show(container.querySelector('.ln-views')!);
    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS * 3); });
    expect(pressed()).toBe('Overview');
    await click(button(container, 'Play tour'));
    await act(async () => { vi.advanceTimersByTime(TOUR_STEP_MS); });
    expect(pressed()).toBe('Replies');
  });

  it('lists the page’s jobs in the side panel example, opens a picked one in its place, and leads back to it', async () => {
    const { container } = await demo();
    const panel = container.querySelector('.ln-side')!;
    expect(panel.querySelectorAll('li')).toHaveLength(5);
    expect(text(panel, 'h3')).toBe('2 new jobs');
    await click(button(panel, 'NewBirkenhof EnergyProduct Engineer'));
    expect(text(panel, 'h4')).toBe('Product Engineer');
    expect(panel.querySelectorAll('li')).toHaveLength(5);
    expect(panel.querySelector('a')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Back to list');
    await click(document.activeElement as HTMLButtonElement);
    expect(panel.querySelector('h4')).toBeNull();
    expect(document.activeElement?.querySelector('strong')?.textContent).toBe('Product Engineer');
  });

  it.each(['en', 'de'] as const)('counts the jobs new to Alex in the %s headline', (locale) => {
    const { headline, listings } = LANDING[locale].panel;
    expect(headline).toMatch(new RegExp(`^${listings.filter((item) => item.tone === 'new').length} `));
  });

  it('opens the earlier Fjord Studio application on the board from the side panel example', async () => {
    const { container } = await demo();
    await click(container.querySelector<HTMLButtonElement>('.ln-side li.is-applied button')!);
    await click(container.querySelector('.ln-side a')!);
    expect(text(container, '.ln-tour-tabs button[aria-pressed="true"]')).toBe('Applications');
    expect(document.activeElement?.querySelector('strong')?.textContent).toBe('Fjord Studio');
    expect(document.activeElement?.querySelector('.ln-job-info span')?.textContent).toBe('UI Engineer');
    expect(text(container, '.ln-tour-toggle')).toContain('Play tour');
  });

  it('speaks German on the German page', async () => {
    const { container } = await demo('de');
    await click(button(container.querySelectorAll('.ln-reply')[1]!, 'Absage'));
    expect(text(container.querySelectorAll('.ln-reply')[1]!, '.ln-reply-notice')).toBe('Absage erfasst');
    await click(button(container, 'Bewerbungen'));
    expect(columns(container).Absage).toEqual(['Kranich Logistik', 'Solstice Labs']);
  });
});

describe('Alex’s application story', () => {
  it.each(['en', 'de'] as const)('starts the sample form in %s and lets visitors change languages', async (locale) => {
    const { story, statuses } = LANDING[locale];
    const { container } = await mount(createElement(Story, { copy: story, statuses, locale }));
    expect(container.querySelector('.ln-form')?.getAttribute('lang')).toBe(locale);
    await click(button(container, locale === 'en' ? 'Deutsch' : 'English'));
    expect(container.querySelector('.ln-form')?.getAttribute('lang')).toBe(locale === 'en' ? 'de' : 'en');
  });

  it('fills the form, holds the submit until the required question is answered, and walks to the offer', async () => {
    const { container } = await mount(createElement(Story, { locale: 'en', copy: LANDING.en.story, statuses: LANDING.en.statuses }));
    const action = () => container.querySelector<HTMLButtonElement>('.ln-step button')!;
    const hint = () => text(container, '.ln-sheet-foot .ln-small');
    expect(container.querySelectorAll('.ln-field b')).toHaveLength(0);

    await click(button(container, 'Deutsch'));
    await click(action());
    expect([...container.querySelectorAll('.ln-field b')].map((b) => b.textContent)).toEqual(['75.000 € / Jahr', '01.03.2027', '3 Monate', 'Ja']);
    expect(hint()).toBe('1 Pflichtfeld');

    await click(action());
    expect(text(container, '.ln-cue'), 'an unanswered required field keeps Alex on the form').toBe('You press send.');
    expect(document.activeElement?.id).toBe('ln-work-mode');
    expect(hint()).toBe('Arbeitsort auswählen');

    await click(button(container, 'English'));
    expect([...container.querySelectorAll('.ln-field b')].map((b) => b.textContent)).toEqual(['€75,000 / year', '1 Mar 2027', '3 months', 'Yes']);
    const select = container.querySelector<HTMLSelectElement>('#ln-work-mode')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'hybrid');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(hint()).toBe('Ready for review');

    const cues = [];
    for (let i = 0; i < 5; i++) {
      await click(action());
      cues.push(text(container, '.ln-cue'));
    }
    expect(cues).toEqual(['Who’s gone quiet?', 'A reply just landed.', 'What should I bring?', 'It’s on the calendar.', 'The whole story, in one place.']);
    expect(action().textContent).toBe('Replay the story');

    await click(action());
    expect(text(container, '.ln-cue')).toBe('Still retyping your details?');
    await click(action());
    expect(container.querySelector<HTMLSelectElement>('#ln-work-mode')!.value, 'a replay starts with the question unanswered').toBe('');
  });
});

describe('agent suggestions', () => {
  it('accepts, dismisses and undoes each suggestion, and Reset brings both back', async () => {
    const { container } = await mount(createElement(AgentSuggestions, { copy: LANDING.en.agents }));
    const [first, second] = [...container.querySelectorAll('.ln-suggestion')];
    await click(button(first!, 'Accept'));
    expect(text(first!, '.ln-suggestion-done')).toBe('Data Engineer added to Saved');
    expect(document.activeElement?.textContent).toBe('Undo');
    await click(button(second!, 'Dismiss'));
    expect(text(second!, '.ln-suggestion-done')).toBe('Dismissed');
    await click(button(container, 'Reset'));
    expect([...container.querySelectorAll('.ln-suggestion-done')].map((done) => done.textContent)).toEqual(['', '']);
    expect(buttons(container).filter((b) => b.textContent === 'Accept')).toHaveLength(2);
  });
});

describe('the install guide', () => {
  it('opens on the download of the latest release', async () => {
    const { container } = await mount(createElement(InstallGuide, { copy: LANDING.en.install, send: LANDING.en.send, agentHref: '#' }));
    expect(container.querySelector('a.ln-download')?.getAttribute('href')).toBe('https://github.com/slimabbadi/izipply/releases/latest/download/izipply-chrome.zip');
    expect(button(container, 'Download').getAttribute('aria-pressed')).toBe('true');
  });

  it('copies the build commands, and selects them when the clipboard refuses', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container } = await mount(createElement(InstallGuide, { copy: LANDING.en.install, send: LANDING.en.send, agentHref: '#' }));

    await click(button(container, 'Build from source'));
    await click(button(container, 'Copy commands'));
    expect(writeText).toHaveBeenCalledWith(INSTALL_COMMANDS);
    expect(text(container, '.ln-code-foot .ln-small')).toBe('Copied');

    await click(button(container, 'Copy commands'));
    expect(text(container, '.ln-code-foot .ln-small')).toBe('Selected · Press Ctrl+C or Cmd+C');
    expect(window.getSelection()?.toString()).toBe(INSTALL_COMMANDS);

    await click(button(container, 'Coding agent'));
    expect(text(container, '.ln-code pre')).toMatch(/^Set up izipply for me/);
    expect(button(container, 'Copy prompt')).toBeTruthy();
  });

  it('names the extension’s Agree and use locally button in the download and the build guide', async () => {
    for (const locale of ['de', 'en'] as const) {
      const { container } = await mount(createElement(InstallGuide, { copy: LANDING[locale].install, send: LANDING[locale].send, agentHref: '#' }));
      expect(text(container, 'ol li:last-child b')).toBe('Agree and use locally');
      await click(button(container, LANDING[locale].install.tabs[1]));
      expect(text(container, 'ol li:last-child b')).toBe('Agree and use locally');
    }
  });

  it('does not claim the agent prompt was copied after copying only the commands', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container } = await mount(createElement(InstallGuide, { copy: LANDING.en.install, send: LANDING.en.send, agentHref: '#' }));
    await click(button(container, 'Build from source'));
    await click(button(container, 'Copy commands'));
    expect(text(container, '.ln-code-foot .ln-small')).toBe('Copied');
    await click(button(container, 'Coding agent'));
    expect(text(container, '.ln-code-foot .ln-small')).toBe('');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(INSTALL_COMMANDS);
  });

  it('selects the prompt where the browser has no Clipboard API, as on plain http', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const { container } = await mount(createElement(InstallGuide, { copy: LANDING.de.install, send: LANDING.de.send, agentHref: '#' }));
    await click(button(container, 'Coding-Agent'));
    await click(button(container, 'Anweisung kopieren'));
    expect(text(container, '.ln-code-foot .ln-small')).toBe('Markiert · Strg+C oder Cmd+C');
    expect(window.getSelection()?.toString()).toBe(LANDING.de.install.agent.prompt);
  });
});

describe('sending the page to a computer', () => {
  const send = async (share: unknown, writeText?: unknown) => {
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: writeText ? { writeText } : undefined, configurable: true });
    const { container } = await mount(createElement(SendToComputer, { copy: LANDING.en.send }));
    await click(button(container, 'Send to computer'));
    return text(container, '[aria-live]');
  };
  const link = () => new URL('#install', window.location.href).href;

  it('shares the install section’s address', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await send(share, vi.fn())).toBe('');
    expect(share).toHaveBeenCalledExactlyOnceWith({ title: document.title, url: link() });
  });

  it('does nothing more when the visitor closes the share sheet', async () => {
    const writeText = vi.fn();
    expect(await send(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')), writeText)).toBe('');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies the link when sharing is missing or refused', async () => {
    for (const share of [undefined, vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError'))]) {
      const writeText = vi.fn().mockResolvedValue(undefined);
      expect(await send(share, writeText)).toBe('Link copied. Send it to yourself.');
      expect(writeText).toHaveBeenCalledExactlyOnceWith(link());
    }
  });

  it('shows the address when it can neither share nor copy', async () => {
    const shown = `On your computer, open ${window.location.host}${window.location.pathname}`;
    expect(await send(undefined)).toBe(shown);
    expect(await send(undefined, vi.fn().mockRejectedValue(new Error('denied')))).toBe(shown);
  });
});

describe('motion on the landing page', () => {
  /** jsdom has no layout or animations: place every element by its order in the page and record what is played. */
  function recordMotion() {
    const played: Element[] = [];
    const animate = vi.fn(function (this: Element) {
      played.push(this);
      return { cancel: vi.fn() } as unknown as Animation;
    });
    Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true });
    vi.stubGlobal('DOMRect', class { constructor(public x: number, public y: number, public width: number, public height: number) {} });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { x: 0, y: [...document.querySelectorAll('*')].indexOf(this) * 10, width: 100, height: 40 } as DOMRect;
    });
    return { travelled: () => played.splice(0).filter((node) => node.matches('.ln-job-slot')).map((node) => node.querySelector('strong')!.textContent) };
  }
  afterEach(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

  it('moves a confirmed job across the board the first time the board is opened, and only then', async () => {
    const motion = recordMotion();
    const { container } = await demo();
    await click(button(container, 'Applications'));
    expect(motion.travelled(), 'nothing was confirmed yet').toEqual([]);
    await click(button(container, 'Overview'));
    await click(button(container, 'Mark as interviewing'));
    await click(button(container, 'Applications'));
    expect(motion.travelled()).toContain('Nordlicht Software');
    await click(button(container, 'Overview'));
    await click(button(container, 'Applications'));
    expect(motion.travelled()).toEqual([]);
  });

  it('plays nothing under reduced motion', async () => {
    reducedMotion = true;
    recordMotion();
    const { container } = await demo();
    await click(button(container, 'Mark as interviewing'));
    await click(button(container, 'Applications'));
    await click(container.querySelector('.ln-side-row')!);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  it('underlines only the chosen tab', async () => {
    const { container } = await demo();
    await click(button(container, 'Calendar'));
    expect([...container.querySelectorAll('.ln-tab-line')].map((line) => line.parentElement!.textContent)).toEqual(['Calendar']);
  });

  it('scrolls smoothly to in-page links, but not for the skip link or under reduced motion', async () => {
    const root = document.documentElement;
    const { container } = await mount(createElement(Fragment, null,
      createElement(SiteMotion),
      createElement('a', { href: '#install', id: 'section' }, 'Installation'),
      createElement('a', { href: '#content', className: 'lp-skip' }, 'Skip'),
    ));
    vi.useFakeTimers();
    await click(container.querySelector('.lp-skip')!);
    expect(root.style.scrollBehavior).toBe('');
    await click(container.querySelector('#section')!);
    expect(root.style.scrollBehavior).toBe('smooth');
    vi.advanceTimersByTime(100);
    expect(root.style.scrollBehavior, 'later scrolling, by keyboard focus for one, stays instant').toBe('');
    reducedMotion = true;
    await click(container.querySelector('#section')!);
    expect(root.style.scrollBehavior).toBe('');
  });
});
