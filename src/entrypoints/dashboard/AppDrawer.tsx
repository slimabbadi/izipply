import { launch } from '@/lib/tasks';
import { lazy, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Application, CompanyMeta, ResumeVariant, Status, VariantLink } from '@/lib/types';
import { STATUS_LABEL, STATUSES, compareStatusEvents } from '@/lib/types';
import { relativeDay } from '@/lib/dates';
import { extractJob, urlKey } from '@/lib/job';
import { lastActivityAt, safePostingUrl } from '@/lib/list-view';
import {
  addApplication, deleteApplication, getSettings, id, linkVariant, undoApplication, undoStatus, updateApplication,
} from '@/lib/store';
import { isTombstone, liveVariants } from '@/lib/variants';
import { sanitizeCompanyMeta, sanitizeItems } from '@/lib/job-details';
import { duplicateOf } from '@/lib/duplicate';
import { parsePostingSections } from '@/lib/posting-sections';
import { statusColor } from '@/ui/status';
import { OPEN_IN_IZIPPLY, RESUME_FIT } from '@/lib/vocab';
import { serverJobLink } from '@/lib/sync-status';
import type { SyncStatus } from '@/lib/sync-status';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { CompanyCard, ItemList } from './JobDetails';

const AtsFitView = lazy(() => import('./AtsFitView').then((module) => ({ default: module.AtsFitView })));

interface Draft {
  url: string;
  company: string;
  title: string;
  location: string;
  status: Status;
  appliedDate: string;
  notes: string;
  postingText: string;
  source: string;
  companyMeta: CompanyMeta;
  requirements: string[];
  tasks: string[];
}

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'requirements', label: 'Requirements' },
  { id: 'fit', label: RESUME_FIT },
  { id: 'notes', label: 'Notes & posting' },
  { id: 'history', label: 'History' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const toDateInput = (t?: number) => {
  if (!t) return '';
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Noon local time, so the date doesn't slip a day across time zones; today's noon never lands in the future. */
const fromDateInput = (s: string) => {
  if (!s) return undefined;
  const at = new Date(`${s}T12:00:00`).getTime();
  const now = Date.now();
  return s === toDateInput(now) && at > now ? now : at;
};

function draftOf(app: Application | null): Draft {
  return {
    url: app?.url ?? '',
    company: app?.company ?? '',
    title: app?.title ?? '',
    location: app?.location ?? '',
    status: app?.status ?? 'applied',
    appliedDate: toDateInput(app?.appliedAt ?? (app ? undefined : Date.now())),
    notes: app?.notes ?? '',
    postingText: app?.postingText ?? '',
    source: app?.source ?? '',
    companyMeta: app?.companyMeta ?? {},
    requirements: app?.requirements ?? [],
    tasks: app?.tasks ?? [],
  };
}

/** What a save should write for the posting details: only what was edited here, cleaned. */
function changedDetails(draft: Draft, initial: Draft) {
  const next = {
    companyMeta: sanitizeCompanyMeta(draft.companyMeta),
    requirements: sanitizeItems(draft.requirements),
    tasks: sanitizeItems(draft.tasks),
  };
  const before = {
    companyMeta: sanitizeCompanyMeta(initial.companyMeta),
    requirements: sanitizeItems(initial.requirements),
    tasks: sanitizeItems(initial.tasks),
  };
  // An untouched detail stays out of the patch, so one that synced in meanwhile is kept.
  return {
    ...(JSON.stringify(next.companyMeta) !== JSON.stringify(before.companyMeta) && { companyMeta: next.companyMeta }),
    ...(JSON.stringify(next.requirements) !== JSON.stringify(before.requirements) && { requirements: next.requirements }),
    ...(JSON.stringify(next.tasks) !== JSON.stringify(before.tasks) && { tasks: next.tasks }),
  };
}

/** Page details fill the gaps only; what is already typed stays. */
const fillGaps = (typed: CompanyMeta, found: Partial<CompanyMeta> = {}): CompanyMeta => ({
  ...found,
  ...Object.fromEntries(Object.entries(typed).filter(([, value]) => value.trim())),
});

const count = (n: number, noun: string) => `${n} ${n === 1 ? noun : `${noun}s`}`;

/** "12 Dec, 19:40" for the correction trail. */
const changedAt = (at: number) =>
  new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function AppDrawer({ app, others = [], resumeText, sync, onClose, variants = [], link, onStatusChanged, onUndone }: {
  app: Application | null;
  /** Every saved job, so an edit can show the one it would duplicate before it saves. */
  others?: Application[];
  resumeText: string;
  sync?: SyncStatus;
  onClose: () => void;
  variants?: ResumeVariant[];
  link?: VariantLink;
  /** Called after a save that moved the job, so the page can offer Undo. */
  onStatusChanged?: (app: Application, status: Status) => void;
  /** Called after Undo in the drawer took the latest status change back. */
  onUndone?: (name: string, status: Status) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(app));
  const initial = useRef(draft);
  /** True until a posting text is read or typed: text read later fills only a job that never had any. */
  const postingAbsent = useRef(app ? app.postingText === undefined : true);
  const [tab, setTab] = useState<TabId>('overview');
  const [parseMessage, setParseMessage] = useState('');
  const [reading, setReading] = useState(false);
  const [urlMessage, setUrlMessage] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [variantLink, setVariantLink] = useState<VariantLink | undefined>(link);
  const [variantProblem, setVariantProblem] = useState('');
  const [savingVariant, setSavingVariant] = useState(false);
  const [copied, setCopied] = useState(false);
  // The saved job this edit would sit beside, shown once and saved through on the next press.
  const [duplicate, setDuplicate] = useState<Application | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The parent passes a new function on every render; the effect below must run once per open.
  const close = useRef(onClose);
  close.current = onClose;
  const isNew = !app;
  /** Absent with sync off, and while this job's own change is still waiting to send. */
  const serverHref = sync && app ? serverJobLink(sync, app.id) : undefined;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.querySelector<HTMLElement>('input, textarea')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab' || !panel.current) return;
      // The drawer is modal: Tab cycles inside it instead of reaching the page behind.
      const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')]
        .filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && !el.closest('[hidden]'));
      const [first, last] = [stops[0], stops[stops.length - 1]];
      if (!first || !last) return;
      const wrapTo = e.shiftKey && document.activeElement === first ? last : !e.shiftKey && document.activeElement === last ? first : null;
      if (!wrapTo) return;
      e.preventDefault();
      wrapTo.focus();
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      // Closing returns to the card or button that opened it, if it is still on the page.
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    if (key === 'company' || key === 'title') setDuplicate(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };
  const postingUrl = safePostingUrl(draft.url);

  /** The saved job a changed company or role would duplicate; an unchanged pair never warns. */
  const duplicateMatch = () => (app ? duplicateOf(draft, app, others) : undefined);

  useEffect(() => {
    setVariantLink(link);
  }, [link]);

  const liveResumeVariants = liveVariants(variants);
  const linkedVariant = variantLink ? variants.find((variant) => variant.id === variantLink.variantId) : undefined;
  const linkedLabel = !variantLink
    ? ''
    : linkedVariant
      ? `${linkedVariant.name}${isTombstone(linkedVariant) ? ' (deleted)' : ''}`
      : 'Variant missing';
  const linkedOptions = variantLink && !liveResumeVariants.some((variant) => variant.id === variantLink.variantId)
    ? [{ id: variantLink.variantId, label: linkedLabel }]
    : [];
  const variantName = (variantId: string) => {
    const variant = variants.find((item) => item.id === variantId);
    return variant ? `${variant.name}${isTombstone(variant) ? ' (deleted)' : ''}` : 'Variant missing';
  };

  function changeVariant(variantId: string) {
    if (!app || !variantId || variantId === variantLink?.variantId) return;
    setVariantProblem('');
    setSavingVariant(true);
    launch('changing the résumé variant', async () => {
      try {
        const saved = await linkVariant(app.id, variantId);
        if (saved) setVariantLink(saved);
      } catch (error) {
        console.error('izipply: could not change the résumé variant:', error);
        setVariantProblem('Couldn’t change the résumé variant. Try again.');
      } finally {
        setSavingVariant(false);
      }
    });
  }

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copyPosting() {
    if (!postingUrl) return;
    try {
      await navigator.clipboard.writeText(postingUrl);
      setUrlMessage('');
      setCopied(true);
    } catch {
      setCopied(false);
      setUrlMessage('Couldn’t copy the link. Open it and copy from the address bar.');
    }
  }

  async function readLink() {
    setUrlMessage('');
    let url: URL;
    try {
      url = new URL(draft.url.trim());
    } catch {
      setUrlMessage('That doesn’t look like a full link. Paste it including https://');
      return;
    }
    setReading(true);
    try {
      const [res, settings] = await Promise.all([fetch(url, { credentials: 'omit' }), getSettings()]);
      if (!res.ok) throw new Error(String(res.status));
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const job = extractJob(doc, url.href);
      const fillText = settings.savePostingText !== false && !!job.postingText && postingAbsent.current;
      if (fillText) postingAbsent.current = false;
      setDuplicate(null);
      setDraft((d) => ({
        ...d,
        company: job.company || d.company,
        title: job.title || d.title,
        location: job.location || d.location,
        source: job.source,
        companyMeta: fillGaps(d.companyMeta, job.companyMeta),
        requirements: d.requirements.some((item) => item.trim()) ? d.requirements : job.requirements ?? d.requirements,
        tasks: d.tasks.some((item) => item.trim()) ? d.tasks : job.tasks ?? d.tasks,
        ...(fillText && { postingText: job.postingText! }),
      }));
      const lists = [
        job.requirements && count(job.requirements.length, 'requirement'),
        job.tasks && count(job.tasks.length, 'task'),
      ].filter(Boolean).join(' and ');
      const savedText = fillText ? ' Posting text saved from the posting.' : '';
      setUrlMessage(job.title
        ? `Filled in from the posting${lists ? `, with ${lists}` : ''}.${savedText} Check it before saving.`
        : 'The page didn’t say much. Fill in the rest yourself.');
    } catch {
      setUrlMessage('Couldn’t load that page. Fill in the details yourself.');
    } finally {
      setReading(false);
    }
  }

  function parsePosting() {
    const found = parsePostingSections(draft.postingText);
    const requirements = sanitizeItems([...draft.requirements, ...found.requirements]);
    const tasks = sanitizeItems([...draft.tasks, ...found.tasks]);
    const newRequirements = requirements.length - sanitizeItems(draft.requirements).length;
    const newTasks = tasks.length - sanitizeItems(draft.tasks).length;
    setDraft((d) => ({ ...d, requirements, tasks, companyMeta: fillGaps(d.companyMeta, found.companyMeta) }));
    setParseMessage(newRequirements || newTasks
      ? `Added ${count(newRequirements, 'requirement')} and ${count(newTasks, 'task')}. Check them before saving.`
      : 'Nothing new found. izipply looks for headings such as Requirements, Your tasks, Dein Profil or Aufgaben.');
  }

  function onTabKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const at = tabs.findIndex((t) => t.id === tab);
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!.id;
    setTab(next);
    panel.current?.querySelector<HTMLElement>(`#drawer-tab-${next}`)?.focus();
  }

  const tabs = isNew ? TABS.filter((t) => t.id !== 'history') : TABS;
  const tabPanel = (name: TabId) => ({
    role: 'tabpanel', id: `drawer-panel-${name}`, 'aria-labelledby': `drawer-tab-${name}`,
    className: 'drawer-section', 'data-tab': name, hidden: tab !== name,
  });

  const report = (action: string) => (error: unknown) => {
    console.error(`Could not ${action}:`, error);
    setFormMessage(`Couldn’t ${action}. Try again.`);
  };

  async function save() {
    const appliedAt = fromDateInput(draft.appliedDate);
    const fields = {
      url: draft.url.trim(),
      urlKey: draft.url.trim() ? urlKey(draft.url.trim()) : '',
      company: draft.company.trim(),
      title: draft.title.trim(),
      location: draft.location.trim(),
      status: draft.status,
      notes: draft.notes,
      // Kept as written; an edited or emptied field clears saved text, while an untouched empty field stays absent.
      ...(draft.postingText.trim()
        ? { postingText: draft.postingText }
        : draft.postingText !== initial.current.postingText
          ? { postingText: '' }
          : {}),
      source: draft.source,
      // Not sent yet means no applied date, or it would count toward this week's tally.
      appliedAt: draft.status === 'saved' || draft.status === 'filled' ? undefined : appliedAt,
      ...changedDetails(draft, initial.current),
    };
    if (app) {
      const twin = duplicateMatch();
      if (twin && !duplicate) {
        setDuplicate(twin);
        return;
      }
      await updateApplication(app.id, fields);
      if (app.status !== draft.status) onStatusChanged?.(app, draft.status);
      onClose();
      return;
    }
    if (!fields.company && !fields.title) {
      setTab('overview');
      setFormMessage('Add at least a company or a role.');
      return;
    }
    const now = Date.now();
    const newId = id();
    const saved = await addApplication({
      id: newId, ...fields, createdAt: now, updatedAt: now, history: [{ status: fields.status, at: now }],
    });
    if (saved.id !== newId) {
      setFormMessage(`You already track this job (${STATUS_LABEL[saved.status]}). Search for ${saved.company} to open it.`);
      return;
    }
    onClose();
  }

  async function remove() {
    if (!app || !confirm(`Delete ${app.title || 'this job'} at ${app.company}? This can’t be undone.`)) return;
    await deleteApplication(app.id);
    onClose();
  }

  const undoBack = app ? undoStatus(app) : undefined;
  async function undoLastStatus() {
    if (!app) return;
    const name = app.company || app.title || 'The job';
    setFormMessage('');
    try {
      const undone = await undoApplication({ id: app.id, expected: app.status });
      if (!undone) {
        setFormMessage('That change can’t be undone any more: the status has moved on since.');
        return;
      }
      onUndone?.(name, undone.status);
      onClose();
    } catch {
      setFormMessage('That change wasn’t taken back. Try again.');
    }
  }

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" ref={panel}>
        <div className="drawer-head">
          <div>
            <h2 id="drawer-title">{isNew ? 'Add a job' : draft.company || 'Job'}</h2>
            {!isNew && draft.location && <p className="muted small">{draft.location}</p>}
          </div>
          <div className="drawer-head-actions">
            {serverHref && (
              <a className="btn quiet" href={serverHref} target="_blank" rel="noreferrer noopener">{OPEN_IN_IZIPPLY}</a>
            )}
            <button className="btn quiet" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="drawer-tabs" role="tablist" aria-label="Job sections" onKeyDown={onTabKey}>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" id={`drawer-tab-${t.id}`} aria-controls={`drawer-panel-${t.id}`}
              aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <form
          className="drawer-form"
          onSubmit={(e) => {
            e.preventDefault();
            save().catch(report('save this job'));
          }}
          // A field on another tab can't show its error, so its tab is opened first.
          onInvalidCapture={(e) => {
            const name = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab as TabId | undefined;
            if (name && name !== tab) flushSync(() => setTab(name));
          }}
        >
          <div className="drawer-body">
            <div {...tabPanel('overview')}>
              <label className="field">
                <span>Link to the posting</span>
                <div className="row">
                  <input type="url" value={draft.url} placeholder="https://"
                    onChange={(e) => {
                      set('url', e.target.value);
                      setUrlMessage('');
                      setCopied(false);
                    }} />
                  <button className="btn" type="button" onClick={() => launch('reading the posting', readLink)} disabled={!draft.url || reading}>
                    {reading ? 'Reading…' : 'Read details'}
                  </button>
                </div>
              </label>
              {postingUrl && (
                <div className="actions">
                  <a className="btn" href={postingUrl} target="_blank" rel="noreferrer noopener">
                    Open posting
                  </a>
                  <button className="btn" type="button" onClick={() => launch('copying the link', copyPosting)}>
                    {copied ? 'Copied' : 'Copy URL'}
                  </button>
                </div>
              )}
              {urlMessage && (
                <p className="form-message" role="status">
                  {urlMessage}
                </p>
              )}
              <label className="field">
                <span>Company</span>
                <input type="text" value={draft.company} onChange={(e) => set('company', e.target.value)} />
              </label>
              <label className="field">
                <span>Role</span>
                <input type="text" value={draft.title} onChange={(e) => set('title', e.target.value)} />
              </label>
              <label className="field">
                <span>Location</span>
                <input type="text" value={draft.location} onChange={(e) => set('location', e.target.value)} />
              </label>
              <div className="row">
                <label className="field">
                  <span>Status</span>
                  <select value={draft.status} onChange={(e) => set('status', e.target.value as Status)}>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Applied on</span>
                  <input type="date" min="2000-01-01" value={draft.appliedDate} onChange={(e) => set('appliedDate', e.target.value)} />
                </label>
              </div>
              {app && (
                <div className="field">
                  <span>Résumé used</span>
                  <select
                    id="drawer-variant"
                    aria-label="Résumé used"
                    value={variantLink?.variantId ?? ''}
                    disabled={savingVariant || (!variantLink && !liveResumeVariants.length)}
                    onChange={(e) => changeVariant(e.target.value)}
                  >
                    {!variantLink && <option value="">Not recorded</option>}
                    {linkedOptions.map((option) => (
                      <option key={option.id} value={option.id}>{option.label}</option>
                    ))}
                    {liveResumeVariants.filter((variant) => !linkedOptions.some((option) => option.id === variant.id)).map((variant) => (
                      <option key={variant.id} value={variant.id}>{variant.name}</option>
                    ))}
                  </select>
                  {linkedVariant && !isTombstone(linkedVariant) && (
                    <small>{linkedVariant.fileName}</small>
                  )}
                  {variantLink?.source === 'default' && (
                    <small>Assumed from your last choice. Correct it if this application used another résumé.</small>
                  )}
                  {variantLink?.corrections.map((correction, index) => (
                    <small key={`${correction.at}-${index}`}>
                      Changed {changedAt(correction.at)}
                      {correction.from ? `: ${variantName(correction.from)} → ${variantName(correction.to)}` : ` to ${variantName(correction.to)}`}
                    </small>
                  ))}
                  {!variantLink && !liveResumeVariants.length && (
                    <small>No résumé variants yet. <a href="#profile" target="_blank">Add one on Profile</a>.</small>
                  )}
                  {variantProblem && <p className="problem" role="status">{variantProblem}</p>}
                </div>
              )}
              {app && undoBack && (
                <div className="row">
                  <p className="hint">
                    Moved to {STATUS_LABEL[app.status]}.{' '}
                    <button type="button" className="btn quiet" onClick={() => launch('undoing the status change', undoLastStatus)}>Undo</button>{' '}
                    back to {STATUS_LABEL[undoBack]}.
                  </p>
                </div>
              )}
              <CompanyCard meta={draft.companyMeta}
                onChange={(key, value) => setDraft((d) => ({ ...d, companyMeta: { ...d.companyMeta, [key]: value } }))} />
              {app && (
                <p className="hint">
                  Last activity {relativeDay(lastActivityAt(app) ?? app.createdAt).toLowerCase()}. It changes when you save this
                  job or move it to another status here. Email replies aren’t kept in this browser, so they don’t count.
                </p>
              )}
            </div>

            <div {...tabPanel('requirements')}>
              <div className="parse">
                <button className="btn" type="button" onClick={parsePosting} disabled={!draft.postingText.trim()}>
                  Parse from posting text
                </button>
                {!draft.postingText.trim() && (
                  <p className="hint">
                    Paste the posting under{' '}
                    <button type="button" className="linklike" onClick={() => setTab('notes')}>Notes &amp; posting</button>{' '}
                    to use this.
                  </p>
                )}
              </div>
              {parseMessage && <p className="form-message" role="status">{parseMessage}</p>}
              <ItemList title="Requirements" noun="requirement" items={draft.requirements} onChange={(items) => set('requirements', items)} />
              <ItemList title="Tasks" noun="task" items={draft.tasks} onChange={(items) => set('tasks', items)} />
            </div>

            <div {...tabPanel('fit')}>
              {tab === 'fit' && (
                <LazyBoundary
                  onClose={onClose}
                  fallback={<div className="empty" role="status" aria-busy="true"><p className="muted">Loading resume fit…</p></div>}
                >
                  <AtsFitView resumeText={resumeText} title={draft.title} postingText={draft.postingText}
                    requirements={draft.requirements} tasks={draft.tasks} onAddRequirements={() => setTab('requirements')} />
                </LazyBoundary>
              )}
            </div>

            <div {...tabPanel('notes')}>
              <label className="field">
                <span>Notes</span>
                <textarea
                  rows={6}
                  value={draft.notes}
                  onChange={(e) => set('notes', e.target.value)}
                  placeholder="Recruiter name, salary range, follow-up dates"
                />
              </label>
              <label className="field">
                <span>Posting text</span>
                <textarea
                  rows={12}
                  value={draft.postingText}
                  maxLength={20_000}
                  aria-describedby="drawer-posting-help"
                  onChange={(e) => {
                    postingAbsent.current = false;
                    set('postingText', e.target.value);
                    setParseMessage('');
                  }}
                  placeholder="Paste the posting here to read it again on your server"
                />
              </label>
              <p className="hint" id="drawer-posting-help">
                Saved from the posting when you record a job or choose Read details. It stays if the posting comes down.
                Change or clear it here; izipply won’t overwrite your text.
              </p>
            </div>

            {app && (
              <div {...tabPanel('history')}>
                {app.history.length > 0 ? (
                  <section className="history" aria-label="Status history">
                    <ol>
                      {[...app.history].sort(compareStatusEvents).reverse().map((h, i) => (
                        <li key={i} style={{ '--s': statusColor(h.status) } as CSSProperties}>
                          <span>{STATUS_LABEL[h.status]}</span>
                          <time className="muted">{new Date(h.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : (
                  <p className="muted">No status changes recorded yet.</p>
                )}
              </div>
            )}
          </div>

          <div className="drawer-foot">
            {duplicate && (
              <p className="form-message" role="alert">
                You already track {duplicate.company} — {duplicate.title} ({STATUS_LABEL[duplicate.status]}).
                Saving would track it twice. Change the company or role, or press Save anyway.
              </p>
            )}
            {formMessage && (
              <p className="form-message" role="status">
                {formMessage}
              </p>
            )}
            <div className="drawer-actions">
              <button className="btn primary" type="submit">
                {isNew ? 'Add job' : duplicate ? 'Save anyway' : 'Save changes'}
              </button>
              {app && (
                <button className="btn quiet danger" type="button" onClick={() => void remove().catch(report('delete this job'))}>
                  Delete
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
