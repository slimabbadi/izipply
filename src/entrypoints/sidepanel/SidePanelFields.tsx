import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { browser } from 'wxt/browser';
import type { RowStatus } from '@/lib/fill';
import { isMissingReceiver, sendToExtension, sendToTab } from '@/lib/messaging';
import { editAnswer, findApplication, id, saveCoverLetter, saveResume, updateProfile } from '@/lib/store';
import { launch } from '@/lib/tasks';
import { STATUS_LABEL } from '@/lib/types';
import type { FillReport, Resume } from '@/lib/types';
import { lastVariant, liveVariants } from '@/lib/variants';
import { useStore } from '@/ui/useStore';
import { copyText } from '@/content/copy-text';
import { PANEL_PORT_NAME } from '@/content/panel-protocol';
import type {
  LastFillView,
  PanelFieldRow,
  PanelPortMessage,
  PanelRequest,
  PanelState,
} from '@/content/panel-state';

const SECTIONS: { status: RowStatus; title: string; short: string; note: string }[] = [
  { status: 'confirm', title: 'Needs your confirmation', short: 'To confirm', note: 'izipply asks before attaching a saved document here.' },
  { status: 'missing', title: 'Missing from your profile', short: 'Missing', note: 'izipply knows these fields but has nothing saved for them.' },
  { status: 'unknown', title: 'No saved answer', short: 'No answer', note: 'Questions your profile doesn’t cover. Answers you add here are reused on later forms.' },
  { status: 'ready', title: 'Ready to fill', short: 'Ready', note: '' },
  { status: 'onPage', title: 'Already filled on the page', short: 'Filled', note: '' },
];

const MAX_FILE = 8 * 1024 * 1024;

class UnreachableError extends Error {
  constructor(cause: unknown) {
    super('This page can’t be read by the side panel.', { cause });
    this.name = 'UnreachableError';
  }
}

async function panelStateFor(tabId: number, variantId: string | null): Promise<PanelState> {
  const request: PanelRequest = { type: 'panel-state', variantId };
  const read = async (): Promise<PanelState | undefined> => {
    const result = await sendToTab<PanelState | undefined>(tabId, request, 0);
    return result && typeof result === 'object' && 'rows' in result ? result : undefined;
  };
  try {
    const direct = await read();
    if (direct) return direct;
  } catch (error) {
    // No content script in the tab at all: still try the lazy injection, which fails cleanly on browser pages.
    if (!isMissingReceiver(error)) throw error;
  }
  try {
    // content.js is listening but the lazy panel.js handler is not there yet (or the tab predates install).
    const results = await browser.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ['/content-scripts/panel.js'],
    });
    const attached = Array.isArray(results)
      && results.some((result) => result && typeof result === 'object' && 'result' in result && result.result === true);
    if (!attached) throw new Error('The panel script did not attach on this page.');
    const after = await read();
    if (!after) throw new Error('The panel state handler did not answer.');
    return after;
  } catch (injectionError) {
    throw new UnreachableError(injectionError);
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

interface Notice {
  text: string;
  error?: boolean;
}

export interface SidePanelFieldsProps {
  /** The host window's active tab: `undefined` while resolving, `null` when the window has none. */
  tabId: number | null | undefined;
  /** Changes when the active tab navigates or the tab itself changes. */
  tabRevision: number;
  /** Changes when extension storage changes, so rows and the variant picker stay fresh. */
  storeRevision: number;
}

export function SidePanelFields({ tabId, tabRevision, storeRevision }: SidePanelFieldsProps) {
  const data = useStore();
  const [state, setState] = useState<PanelState | null>(null);
  const [lastFill, setLastFill] = useState<LastFillView | null>(null);
  const [restricted, setRestricted] = useState(false);
  const [loading, setLoading] = useState(tabId !== undefined);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [chosenVariantId, setChosenVariantId] = useState<string | null | undefined>(undefined);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [refreshToken, setRefreshToken] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const contextGen = useRef(0);
  const fetchGen = useRef(0);
  const portCleanupRef = useRef<null | (() => void)>(null);
  const copyAttempt = useRef(0);

  const dataLoaded = data !== null;
  const variants = data?.variants ?? [];
  const live = liveVariants(variants);
  const defaultVariant = data ? lastVariant(variants, data.variantLinks ?? {}) : undefined;
  const selectedVariant = chosenVariantId === null
    ? undefined
    : typeof chosenVariantId === 'string'
      ? live.find((variant) => variant.id === chosenVariantId) ?? defaultVariant
      : defaultVariant;
  const variantId = selectedVariant?.id ?? null;

  const say = (text: string, error = false) => setNotice({ text, error });

  const closePanelPort = useCallback(() => {
    const cleanup = portCleanupRef.current;
    portCleanupRef.current = null;
    cleanup?.();
  }, []);

  const connectPanelPort = useCallback((tab: number, context: number) => {
    if (portCleanupRef.current || contextGen.current !== context) return;
    let port: ReturnType<typeof browser.tabs.connect>;
    try {
      port = browser.tabs.connect(tab, { name: PANEL_PORT_NAME, frameId: 0 });
    } catch (error) {
      console.error('izipply: couldn’t connect the side panel to this page:', error);
      return;
    }
    let cleanup: () => void = () => {};
    const onMessage = (message: unknown) => {
      if (contextGen.current !== context) return;
      if (!message || typeof message !== 'object' || !('type' in message)) return;
      const msg = message as Partial<PanelPortMessage>;
      if (msg.type !== 'last-fill') return;
      setLastFill(msg.lastFill && typeof msg.lastFill === 'object' ? msg.lastFill as LastFillView : null);
    };
    const onDisconnect = () => {
      if (portCleanupRef.current === cleanup) portCleanupRef.current = null;
      if (contextGen.current === context) setLastFill(null);
    };
    cleanup = () => {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
      try {
        port.disconnect();
      } catch {
        // The content script already went away with the page.
      }
    };
    portCleanupRef.current = cleanup;
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
  }, []);

  // A tab switch, navigation or close resets everything that belonged to the previous page.
  useEffect(() => {
    const context = ++contextGen.current;
    closePanelPort();
    setState(null);
    setLastFill(null);
    setRestricted(false);
    setLoading(tabId !== undefined);
    setNotice(null);
    setBusy(false);
    setExpanded(new Set());
    setChosenVariantId(undefined);
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate port messages from the previous tab
      if (contextGen.current === context) contextGen.current++;
      closePanelPort();
    };
  }, [tabId, tabRevision, closePanelPort]);

  useEffect(() => {
    if (!dataLoaded || tabId === undefined) return;
    const gen = ++fetchGen.current;
    const contextAtStart = contextGen.current;
    const stale = () => fetchGen.current !== gen || contextGen.current !== contextAtStart;
    if (tabId === null) {
      setState(null);
      setLastFill(null);
      setRestricted(true);
      setLoading(false);
      closePanelPort();
      return () => { if (fetchGen.current === gen) fetchGen.current++; };
    }
    setLoading(true);
    launch('reading the side panel fields', async () => {
      try {
        const next = await panelStateFor(tabId, variantId);
        if (stale()) return;
        setState(next);
        setRestricted(false);
        setLoading(false);
        connectPanelPort(tabId, contextAtStart);
      } catch (error) {
        if (stale()) return;
        setState(null);
        setLastFill(null);
        setRestricted(true);
        setLoading(false);
        closePanelPort();
        if (!(error instanceof UnreachableError) && !isMissingReceiver(error)) {
          console.error('izipply: couldn’t read this page for the side panel:', error);
        }
      }
    });
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- ignore a late field response for an older tab or store state
      if (fetchGen.current === gen) fetchGen.current++;
    };
  }, [tabId, tabRevision, storeRevision, variantId, dataLoaded, refreshToken, closePanelPort, connectPanelPort]);

  function attempt(what: string, work: () => Promise<unknown>) {
    launch(`side panel: ${what}`, async () => {
      try {
        await work();
      } catch (error) {
        console.error(`izipply: could not ${what}:`, error);
        say(`Couldn't ${what}. Try again.`, true);
      }
    });
  }

  async function copyRow(row: PanelFieldRow) {
    const attemptId = ++copyAttempt.current;
    const name = row.question || 'field';
    const copied = await copyText(row.copyValue, rootRef.current ?? document.body);
    if (attemptId !== copyAttempt.current) return;
    say(copied ? `Copied ${name}` : `Couldn't copy ${name}`);
  }

  function revealRow(row: PanelFieldRow) {
    if (tabId == null) return;
    const activeTab = tabId;
    const context = contextGen.current;
    launch('revealing a field on the page', async () => {
      try {
        const reached = await sendToTab<boolean>(activeTab, { type: 'panel-reveal', ref: row.ref }, 0);
        if (contextGen.current === context && reached !== true) say("Couldn't reach this field on the page", true);
      } catch (error) {
        if (contextGen.current !== context) return;
        if (!isMissingReceiver(error)) console.error('izipply: could not reach the field on the page:', error);
        say("Couldn't reach this field on the page", true);
      }
    });
  }

  async function fillEmpty() {
    if (tabId == null || busy) return;
    const activeTab = tabId;
    const context = contextGen.current;
    const pickedVariant = variantId;
    setBusy(true);
    say('');
    try {
      const report = await sendToTab<FillReport | undefined>(activeTab, { type: 'fill', variantId: pickedVariant });
      if (contextGen.current !== context) return;
      if (!report) say('No application form found on this page.');
      else say(`Filled ${report.filled} fields.${report.needsYou ? ` ${report.needsYou} required ones need you.` : ''}`);
      setRefreshToken((value) => value + 1);
    } catch {
      if (contextGen.current === context) say("Couldn't fill this page. Try again.", true);
    } finally {
      if (contextGen.current === context) setBusy(false);
    }
  }

  async function saveProfileValue(key: string, value: string) {
    await updateProfile({ [key]: value });
    say('Saved to your profile');
  }

  async function saveAnswer(row: PanelFieldRow, text: string) {
    const value = text.trim();
    const answerId = row.answer?.id ?? id();
    if (value) await editAnswer({ kind: 'set', id: answerId, question: row.question, answer: value });
    else if (row.answer) await editAnswer({ kind: 'delete', id: answerId });
    say(value ? 'Answer saved' : 'Answer removed');
  }

  async function saveFile(which: 'resume' | 'coverLetter', file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE) {
      say('That file is over 8 MB, so it wasn’t saved', true);
      return;
    }
    const doc: Resume = {
      name: file.name,
      type: file.type || 'application/pdf',
      size: file.size,
      dataUrl: await readAsDataUrl(file),
    };
    await (which === 'resume' ? saveResume(doc) : saveCoverLetter(doc));
    say(which === 'resume' ? 'Resume saved' : 'Cover letter saved');
  }

  function editor(row: PanelFieldRow) {
    const label = `Your answer for ${row.question}`;
    const profile = data?.profile ?? {};
    if (row.kind === 'file') {
      if (!row.document) return null;
      const which = row.document;
      return (
        <label className="btn">
          {row.value ? 'Replace file' : 'Choose file'}
          <input
            type="file"
            accept=".pdf,.doc,.docx,.txt,.rtf,.odt"
            className="sr-only"
            aria-label={label}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              attempt(which === 'resume' ? 'save the resume' : 'save the cover letter', () => saveFile(which, file));
            }}
          />
        </label>
      );
    }
    if (row.key === 'fullName') {
      return (
        <div data-part="pair">
          {([['firstName', 'First name'], ['lastName', 'Last name']] as const).map(([key, placeholder]) => (
            <label className="field" key={key}>
              <span>{placeholder}</span>
              <input
                key={`${row.ref}:${key}:${profile[key] ?? ''}`}
                type="text"
                defaultValue={profile[key] ?? ''}
                placeholder={placeholder}
                aria-label={placeholder}
                onBlur={(event) => attempt('save to your profile', () => saveProfileValue(key, event.target.value.trim()))}
              />
            </label>
          ))}
        </div>
      );
    }
    if (row.key && row.profileOptions?.length) {
      const key = row.key;
      return (
        <select
          aria-label={label}
          value={profile[key] ?? ''}
          onChange={(event) => attempt('save to your profile', () => saveProfileValue(key, event.target.value))}
        >
          <option value="">Leave blank</option>
          {row.profileOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      );
    }
    if (row.key) {
      const key = row.key;
      return (
        <input
          key={`${row.ref}:${profile[key] ?? ''}`}
          type={key === 'birthDate' ? 'date' : 'text'}
          defaultValue={profile[key] ?? ''}
          aria-label={label}
          onBlur={(event) => attempt('save to your profile', () => saveProfileValue(key, event.target.value.trim()))}
        />
      );
    }
    if (row.choices.length) {
      return (
        <select
          aria-label={label}
          value={row.answer?.answer ?? ''}
          onChange={(event) => attempt('save the answer', () => saveAnswer(row, event.target.value))}
        >
          <option value="">No saved answer</option>
          {row.choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
        </select>
      );
    }
    if (row.multiline) {
      return (
        <textarea
          key={`${row.ref}:${row.answer?.answer ?? ''}`}
          rows={3}
          aria-label={label}
          placeholder="Type an answer to save it"
          defaultValue={row.answer?.answer ?? ''}
          onBlur={(event) => attempt('save the answer', () => saveAnswer(row, event.target.value))}
        />
      );
    }
    return (
      <input
        key={`${row.ref}:${row.answer?.answer ?? ''}`}
        type="text"
        aria-label={label}
        placeholder="Type an answer to save it"
        defaultValue={row.answer?.answer ?? ''}
        onBlur={(event) => attempt('save the answer', () => saveAnswer(row, event.target.value))}
      />
    );
  }

  function renderRow(row: PanelFieldRow) {
    const editable = !row.history && (row.status === 'missing' || row.status === 'unknown' || expanded.has(row.ref));
    const unanswered = row.status === 'missing' || row.status === 'unknown';
    const differs = row.status !== 'onPage' || (row.kind === 'file' ? false : row.shownValue !== row.pageValue);
    return (
      <li key={row.ref} data-status={row.status}>
        <div data-part="row-head">
          <span className="dot" data-status={row.status} aria-hidden="true" />
          <span data-part="question">
            {row.question || 'Unlabelled field'}
            {row.required && <span data-part="req" title="Required"> *</span>}
          </span>
          <button className="btn quiet" type="button" onClick={() => revealRow(row)}>
            {unanswered ? 'Go to field' : 'Show'}
          </button>
          {row.copyValue && (
            <button
              className="btn quiet"
              type="button"
              aria-label={`Copy ${row.question || 'field'}`}
              onClick={() => launch('copying the field value', () => copyRow(row))}
            >
              Copy
            </button>
          )}
        </div>
        <p data-part="source">{row.source}</p>
        {row.status === 'onPage' && (
          <p data-part="value">
            <span className="muted">On the page: </span>
            {row.kind === 'file' ? 'a file is attached' : row.pageValue}
          </p>
        )}
        {!editable && row.value && differs && (
          <p data-part="value">
            {(row.status === 'onPage' || row.history) && <span className="muted">Saved: </span>}
            {row.shownValue}
          </p>
        )}
        {row.status === 'confirm' && <p className="hint">izipply asks before attaching this file.</p>}
        {editable ? editor(row) : !row.history && (row.kind !== 'file' || row.document) && (
          <button
            className="btn quiet"
            type="button"
            onClick={() => setExpanded((previous) => new Set(previous).add(row.ref))}
          >
            Edit
          </button>
        )}
      </li>
    );
  }

  const tracked = state && data ? findApplication(data.applications ?? [], state.job) : undefined;
  const count = (status: RowStatus) => state?.rows.filter((row) => row.status === status).length ?? 0;

  return (
    <div className="sidepanel-fields" ref={rootRef}>
      {tabId === undefined || (!dataLoaded && !restricted) || (loading && !state && !restricted) ? (
        <p className="muted" role="status">Looking at this page…</p>
      ) : restricted ? (
        <div className="empty" role="status">
          <p><strong>Can’t read this page</strong></p>
          <p className="muted">
            Browser pages and the Chrome Web Store are off-limits, so the panel can’t open here. Pages opened before
            installing izipply need a reload.
          </p>
        </div>
      ) : state ? (
        <>
          <header data-part="job">
            {state.job.company || state.job.title ? (
              <>
                <p><strong>{state.job.company || state.job.title}</strong></p>
                {state.job.company && state.job.title && <p className="muted small">{state.job.title}</p>}
                <p data-part="job-state">
                  <span className="dot" data-status={tracked?.status ?? 'untracked'} aria-hidden="true" />
                  {tracked ? STATUS_LABEL[tracked.status] : 'Not tracked yet'}
                </p>
              </>
            ) : (
              <p className="muted small">No job details on this page.</p>
            )}
          </header>
          <div data-part="actions">
            <button
              className="btn primary"
              type="button"
              disabled={busy || count('ready') + count('confirm') === 0}
              onClick={() => launch('filling from the side panel', fillEmpty)}
            >
              {busy ? 'Filling…' : 'Fill empty fields'}
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => attempt('open the dashboard', () => sendToExtension({ type: 'open-dashboard' }))}
            >
              Dashboard
            </button>
          </div>
          {live.length > 0 && (
            <div data-part="variant">
              <label className="field">
                <span>Résumé variant</span>
                <select
                  id="sidepanel-variant"
                  aria-label="Résumé variant"
                  value={selectedVariant?.id ?? ''}
                  onChange={(event) => setChosenVariantId(event.target.value || null)}
                >
                  <option value="">
                    {data?.resume ? `Saved résumé (${data.resume.name})` : 'No résumé'}
                  </option>
                  {live.map((variant) => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
                </select>
              </label>
              <p className="hint">
                {selectedVariant
                  ? [selectedVariant.fileName, selectedVariant.note].filter(Boolean).join(' · ')
                  : 'Uses the single saved résumé.'}
              </p>
            </div>
          )}
          {notice && (
            <p role={notice.error ? 'alert' : 'status'} data-error={notice.error || undefined}>{notice.text}</p>
          )}
          {lastFill && (
            <section data-part="last-fill" aria-labelledby="sidepanel-last-fill">
              <h3 id="sidepanel-last-fill">Last fill</h3>
              <p>{lastFill.headline}</p>
              {lastFill.note && <p>{lastFill.note}</p>}
              {lastFill.groups.map((group) => (
                <div key={group.title} data-part="fill-group">
                  <h4>
                    {group.title}
                    <span className="n">{group.entries.length + group.more}</span>
                  </h4>
                  <ul>
                    {group.entries.map((entry, index) => (
                      <li key={`${group.title}:${index}`}>
                        <span>{entry.label}</span>
                        <span>{entry.source}</span>
                        {entry.reason && <span>{entry.reason}</span>}
                      </li>
                    ))}
                    {group.more > 0 && <li>and {group.more} more</li>}
                  </ul>
                </div>
              ))}
            </section>
          )}
          {state.rows.length === 0 ? (
            <div className="empty">
              <p><strong>No form fields on this page.</strong></p>
              <p className="muted">
                Open a job application and its fields are listed here, with what izipply can fill and what’s missing.
              </p>
              {state.report && (
                <section data-part="report" aria-labelledby="sidepanel-report">
                  <h3 id="sidepanel-report">Report preview</h3>
                  <p>
                    izipply found no fields it recognises on this page. Sending reports isn’t available yet, so nothing
                    leaves this browser.
                  </p>
                  <p>A report would contain exactly this, and never what you typed:</p>
                  <pre>{JSON.stringify(state.report, null, 2)}</pre>
                </section>
              )}
            </div>
          ) : (
            <>
              <div data-part="summary">
                <p>{state.rows.length} {state.rows.length === 1 ? 'field' : 'fields'} on this page</p>
                <ul>
                  {SECTIONS.filter((section) => count(section.status)).map((section) => (
                    <li key={section.status}>
                      <span className="dot" data-status={section.status} aria-hidden="true" />
                      {section.short}
                      <span className="n">{count(section.status)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {SECTIONS.map((section) => {
                const rows = state.rows.filter((row) => row.status === section.status);
                if (!rows.length) return null;
                return (
                  <section key={section.status} aria-labelledby={`sidepanel-section-${section.status}`}>
                    <h3 id={`sidepanel-section-${section.status}`}>
                      <span className="dot" data-status={section.status} aria-hidden="true" />
                      {section.title}
                      <span className="n">{rows.length}</span>
                    </h3>
                    {section.note && <p className="hint">{section.note}</p>}
                    <ul>{rows.map((row) => renderRow(row))}</ul>
                  </section>
                );
              })}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
