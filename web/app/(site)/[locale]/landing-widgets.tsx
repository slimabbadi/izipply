'use client';

import { ArrowRight, ArrowUpRight, Check, Download, RotateCcw } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { DOWNLOAD_URL } from '@/lib/site';
import type { LandingCopy } from './landing-copy';
import { Glide, TabLine, Travel, useFadeOnChange } from './motion';

/** The commands the manual install shows and copies. */
export const INSTALL_COMMANDS = ['git clone https://github.com/slimabbadi/izipply.git', 'cd izipply', 'pnpm install', 'pnpm build'].join('\n');

/** Text with `code` in backticks and **bold** in double asterisks. */
export function Rich({ text }: { text: string }) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**')) return <b key={i}>{part.slice(2, -2)}</b>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** Adds `is-visible` to its child's class once it scrolls into view, for motion that plays once there. */
export function OnVisible({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setSeen(true); observer.disconnect(); }
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className={seen ? `${className} is-visible` : className}>{children}</div>;
}

/** The status each story step shows in the progress bar: steps 4 and 5 are both the interview. */
const PROGRESS_OF_STEP = [0, 1, 2, 3, 4, 4, 5];
const LAST_STEP = 6;

/** Alex's application from the form to the offer, one step per press. Nothing is sent. */
export function Story({ copy, statuses, locale }: { copy: LandingCopy['story']; statuses: LandingCopy['statuses']; locale: 'en' | 'de' }) {
  const [step, setStep] = useState(0);
  const [english, setEnglish] = useState(locale === 'en');
  const [workMode, setWorkMode] = useState('');
  const [nudge, setNudge] = useState(false);
  const [seen, setSeen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  const stepButton = useRef<HTMLButtonElement>(null);
  const cueBox = useRef<HTMLDivElement>(null);
  const hintBox = useRef<HTMLSpanElement>(null);
  const form = english ? copy.forms.en : copy.forms.de;

  useEffect(() => {
    const node = stepButton.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(!!entry?.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const go = (next: number) => {
    if (next !== 1) setWorkMode('');
    if (next === 0) setNotesOpen(false);
    setNudge(false);
    setStep(next);
  };
  const press = () => {
    if (step === 1 && !workMode) {
      select.current?.focus();
      setNudge(true);
      return;
    }
    go((step + 1) % (LAST_STEP + 1));
  };

  const hint = step === 1 ? (nudge && !workMode ? form.choose : workMode ? form.ready : form.missing) : copy.hints[step];
  const screen = Math.max(0, step - 1);
  const [cue, context] = copy.cues[step]!;
  useFadeOnChange(cueBox, step);
  useFadeOnChange(hintBox, hint);

  return (
    <>
      <Travel watch={PROGRESS_OF_STEP[step]} className="ln-progress" role="group" aria-label={copy.stepsLabel}>
        {copy.steps.map((label, i) => (
          <Fragment key={label}>
            {i > 0 && <span className="ln-progress-line" aria-hidden="true" />}
            <button type="button" className={`is-${['accent', 'filled', 'attention', 'applied', 'interviewing', 'offer'][i]}`} aria-pressed={PROGRESS_OF_STEP[step] === i} onClick={() => go(i === 5 ? LAST_STEP : i)}>
              <i className="ln-dot" aria-hidden="true" /> {label}{PROGRESS_OF_STEP[step] === i && <TabLine />}
            </button>
          </Fragment>
        ))}
      </Travel>
      <div className="ln-story">
        <div>
          <div ref={cueBox}>
            <h3 className="ln-cue">{cue}</h3>
            <p className="ln-lede">{context}</p>
          </div>
          <button type="button" className="btn quiet" onClick={() => go(0)}><RotateCcw className="icon" size={16} aria-hidden="true" />{copy.restart}</button>
        </div>
        <div className="ln-sheet">
          <div className="ln-sheet-head"><strong>{copy.role}</strong><span>{copy.company}</span></div>
          <Glide watch={step} swap={screen} aria-live="polite">
            {screen === 0 && (
              <div className="ln-screen">
                <div className="ln-form-head">
                  <span>{copy.formLabel}</span>
                  <Travel watch={english} className="ln-tabs ln-form-langs">
                    <button type="button" lang="de" aria-pressed={!english} onClick={() => setEnglish(false)}>Deutsch{!english && <TabLine />}</button>
                    <button type="button" lang="en" aria-pressed={english} onClick={() => setEnglish(true)}>English{english && <TabLine />}</button>
                  </Travel>
                </div>
                <div className="ln-form" lang={english ? 'en' : 'de'}>
                  {form.labels.map((label, i) => (
                    <div key={i}>
                      <div>{label}</div>
                      <div className={step ? 'ln-field is-filled' : 'ln-field'}>
                        {step > 0 && <span className="ln-enter" style={{ animationDelay: `${i * 70}ms` }}><b>{form.values[i]}</b><Check className="icon" size={14} aria-hidden="true" /></span>}
                      </div>
                      <div className="ln-source">{step === 1 ? (i === 3 ? form.sources.saved : form.sources.profile) : ''}</div>
                    </div>
                  ))}
                </div>
                {step === 1 && (
                  <div className="ln-required" lang={english ? 'en' : 'de'}>
                    <label htmlFor="ln-work-mode" className={workMode ? undefined : 'is-missing'}>{form.question}</label>
                    <select id="ln-work-mode" ref={select} required value={workMode} className={workMode ? 'is-done' : undefined} onChange={(event) => setWorkMode(event.target.value)}>
                      <option value="">{form.choose}</option>
                      <option value="hybrid">{form.options.hybrid}</option>
                      <option value="remote">{form.options.remote}</option>
                    </select>
                  </div>
                )}
              </div>
            )}
            {screen === 1 && (
              <div className="ln-screen">
                <div className="ln-screen-row"><span className="status s-applied">{statuses.applied}</span><span className="is-attention">{copy.followDue}</span></div>
                <div className="ln-follow-bar" />
                <p>{copy.followText}</p>
              </div>
            )}
            {screen === 2 && (
              <div className="ln-screen">
                <div className="ln-screen-row ln-screen-change"><span className="status s-applied">{statuses.applied}</span><ArrowRight className="icon" size={14} aria-hidden="true" /><span className="status s-interviewing">{statuses.interviewing}</span></div>
                <h4 className="ln-mail-title">{copy.reply.title}</h4>
                <p>{copy.reply.body}</p>
              </div>
            )}
            {screen === 3 && (
              <div className="ln-screen">
                <div className="ln-screen-row"><span className="status s-interviewing">{statuses.interviewing}</span><span>{copy.interview.when}</span></div>
                <h4 className="ln-mail-title">{copy.interview.title}</h4>
                <p>{copy.interview.meta}</p>
                <details className="ln-details" open={notesOpen} onToggle={(event) => setNotesOpen(event.currentTarget.open)}>
                  <summary>{copy.interview.notes}</summary>
                  <p>{copy.interview.notesBody}</p>
                </details>
              </div>
            )}
            {screen === 4 && (
              <div className="ln-screen">
                <div className="ln-event is-interviewing">{copy.calendar.when}<p>{copy.calendar.what}</p></div>
                <p className="ln-screen-note">{copy.calendar.note}</p>
              </div>
            )}
            {screen === 5 && (
              <div className="ln-screen">
                <div className="ln-screen-row"><span className="status s-offer">{statuses.offer}</span><span className="ln-small">{copy.offer.meta}</span></div>
                <h4 className="ln-offer-title">{copy.offer.title}</h4>
                <p>{copy.offer.body}</p>
              </div>
            )}
          </Glide>
          <div className="ln-sheet-foot">
            <span ref={hintBox} className="ln-small">{hint}</span>
            <span className={`ln-step${step === 0 ? ' is-prompt' : ''}${seen ? ' is-seen' : ''}`}>
              <button ref={stepButton} type="button" className="btn primary" onClick={press}>{copy.actions[step]}</button>
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

type Suggestion = 'open' | 'accepted' | 'dismissed';

/** Two MCP agent suggestions to accept, dismiss and undo. */
export function AgentSuggestions({ copy }: { copy: LandingCopy['agents'] }) {
  const [states, setStates] = useState<Suggestion[]>(copy.items.map(() => 'open'));
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const id = pendingFocus.current;
    pendingFocus.current = null;
    if (id) root.current?.querySelector<HTMLElement>(`[data-focus="${id}"]`)?.focus({ preventScroll: true });
  }, [states]);

  const set = (index: number, state: Suggestion) => {
    pendingFocus.current = state === 'open' ? `dismiss-${index}` : `undo-${index}`;
    setStates((current) => current.map((value, i) => (i === index ? state : value)));
  };

  return (
    <div className="ln-agents" ref={root}>
      <div className="ln-agents-head">
        {copy.panel}
        <button type="button" className="btn quiet" onClick={() => setStates(copy.items.map(() => 'open'))}>{copy.reset}</button>
      </div>
      {copy.items.map((item, i) => (
        <Glide key={item.action} watch={states[i]} className="ln-suggestion">
          <div className="ln-suggestion-row">
            <div>{item.action}<p>{item.detail}</p></div>
            {states[i] === 'open' ? (
              <div className="ln-suggestion-actions">
                <button type="button" className="btn quiet" data-focus={`dismiss-${i}`} onClick={() => set(i, 'dismissed')}>{copy.dismiss}</button>
                <button type="button" className="btn" onClick={() => set(i, 'accepted')}>{copy.accept}</button>
              </div>
            ) : (
              <button type="button" className="btn" data-focus={`undo-${i}`} onClick={() => set(i, 'open')}>{copy.undo}</button>
            )}
          </div>
          <div className="ln-suggestion-done" aria-live="polite">{states[i] !== 'open' && <span className="ln-enter">{states[i] === 'accepted' ? item.done : copy.dismissed}</span>}</div>
        </Glide>
      ))}
    </div>
  );
}

/** A block of text to copy, with a button that copies it or, without clipboard access, selects it. */
function CopyBlock({ text, label, copied, selected }: { text: string; label: string; copied: string; selected: string }) {
  const pre = useRef<HTMLPreElement>(null);
  // Copying again shows the same words, so the notice plays again to answer the press.
  const [presses, setPresses] = useState(0);
  const [notice, setNotice] = useState('');
  // Without clipboard access (a refusal, or no Clipboard API on plain http), select the text for the visitor to copy.
  const select = () => {
    const node = pre.current;
    const selection = window.getSelection();
    if (!node || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
    setNotice(selected);
  };
  const copy = () => {
    setPresses((n) => n + 1);
    if (!navigator.clipboard) return select();
    navigator.clipboard.writeText(text).then(() => setNotice(copied), select);
  };
  return (
    <div className="ln-code">
      <pre ref={pre} tabIndex={0}>{text}</pre>
      <div className="ln-code-foot">
        <span className="ln-small" aria-live="polite">{notice && <span key={presses} className="ln-enter">{notice}</span>}</span>
        <button type="button" className="btn" onClick={copy}>{label}</button>
      </div>
    </div>
  );
}

/**
 * Shares the install section's address, so someone reading on a phone can continue on a computer. Without a share
 * sheet (some in-app browsers) it copies the link, and without clipboard access it shows the address to open.
 * CSS shows it only on touch devices.
 */
export function SendToComputer({ copy, primary }: { copy: LandingCopy['send']; primary?: boolean }) {
  const [notice, setNotice] = useState('');
  const send = async () => {
    const url = new URL('#install', window.location.href);
    setNotice('');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: document.title, url: url.href });
        return;
      } catch (error) {
        // Closing the share sheet is a choice, not a failure.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await navigator.clipboard.writeText(url.href);
    setNotice(copy.copied);
  };
  const showAddress = () => setNotice(`${copy.open} ${window.location.host}${window.location.pathname}`);
  return (
    <div className="ln-send">
      <button type="button" className={primary ? 'btn primary ln-cta' : 'btn ln-cta'} onClick={() => { send().catch(showAddress); }}>{copy.label}</button>
      <p className="ln-small" aria-live="polite">{notice && <span className="ln-enter">{notice}</span>}</p>
    </div>
  );
}

/** Three ways to install: the release download, the build commands, or a prompt for a coding agent. */
export function InstallGuide({ copy, send, agentHref }: { copy: LandingCopy['install']; send: LandingCopy['send']; agentHref: string }) {
  const [way, setWay] = useState(0);
  const steps = (items: string[]) => items.map((step, i) => (
    <li key={step}><span aria-hidden="true">{i + 1}</span><div><Rich text={step} /></div></li>
  ));
  return (
    <>
      <Travel watch={way} className="ln-tabs ln-install-tabs" role="group" aria-label={copy.tabsLabel}>
        {copy.tabs.map((label, i) => <button key={label} type="button" aria-pressed={way === i} onClick={() => setWay(i)}>{label}{way === i && <TabLine />}</button>)}
      </Travel>
      <Glide watch={way} swap={way}>
      {way === 0 ? (
        <div className="ln-install">
          <div>
            <p className="ln-install-intro">{copy.download.intro}</p>
            <a className="btn primary ln-cta ln-download" href={DOWNLOAD_URL}><Download className="icon" size={16} aria-hidden="true" />{copy.download.button}</a>
            <SendToComputer copy={send} primary />
          </div>
          <div>
            <ol className="ln-numbered">{steps(copy.download.steps)}</ol>
            <details className="ln-details ln-more">
              <summary>{copy.download.update}</summary>
              <p>{copy.download.updateText}</p>
            </details>
          </div>
        </div>
      ) : way === 1 ? (
        <div className="ln-install">
          <div>
            <p className="ln-install-intro">{copy.manual.intro}</p>
            <CopyBlock key={way} text={INSTALL_COMMANDS} label={copy.manual.copy} copied={copy.copied} selected={copy.selected} />
          </div>
          <div>
            <ol className="ln-numbered">{steps(copy.manual.steps)}</ol>
            <details className="ln-details ln-more">
              <summary>{copy.manual.firefox}</summary>
              <p><Rich text={copy.manual.firefoxText} /></p>
            </details>
          </div>
        </div>
      ) : (
        <div className="ln-install">
          <div>
            <p className="ln-install-intro">{copy.agent.intro}</p>
            <CopyBlock key={way} text={copy.agent.prompt} label={copy.agent.copy} copied={copy.copied} selected={copy.selected} />
          </div>
          <div>
            <ol className="ln-numbered">{steps(copy.agent.steps)}</ol>
            <a className="ln-link" href={agentHref}>{copy.agent.link}<ArrowUpRight className="icon" size={16} aria-hidden="true" /></a>
          </div>
        </div>
      )}
      </Glide>
    </>
  );
}
