'use client';

import { inviteDisagrees, kindStatus, settledKind } from '@shared/email-status';
import { launch } from '@shared/tasks';
import { useEffect, useId, useRef, useState } from 'react';
import type { Status } from '@shared/types';
import { STATUS_LABEL } from '@shared/types';
import { HomeOpener, HomeRow, HomeSection, HomeWhen } from '@/components/home-list';
import { HomeRows } from '@/components/home-rows';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useAddFound, useIgnore } from '@/components/use-bulk';
import { useNewMail } from '@/components/whats-new';
import { Button } from '@/components/ui/button';
import { loadFoundEvidenceAction } from '@/lib/actions';
import { EMAIL_OUTCOMES, READS_AS } from '@/lib/email-kinds';
import type { EmailOutcome } from '@/lib/email-kinds';
import type { FoundEmail } from '@/lib/emails';
import { gmailMessageUrl, gmailSearchUrl } from '@/lib/gmail-link';
import styles from './found-applications.module.css';

export interface FoundItem {
  key: string;
  company: string;
  role: string;
  status: Status;
  ids: string[];
  subject: string;
  /** Two readings of one of its emails disagree. */
  disputed: boolean;
  /** One of its emails reads as closed or received while it carries a calendar invitation. */
  inviteDisagrees: boolean;
  /** How long ago the last email came, already worded. */
  last: string;
}

/** The emails behind one row, loaded only once the owner opens it, so the list itself stays narrow. */
export function FoundEvidence({ ids, mailbox, status }: { ids: string[]; mailbox: string; status?: Status }) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [messages, setMessages] = useState<FoundEmail[] | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [missing, setMissing] = useState(0);

  const load = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const result = await loadFoundEvidenceAction(ids);
      setMessages(result.messages);
      setDeciding(result.deciding);
      setMissing(ids.length - result.messages.length);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const first = useRef(load);
  useEffect(() => launch('loading the evidence', first.current), []);

  const again = (
    <button type="button" className="btn quiet" onClick={() => launch('loading the evidence', load)}>
      Try again
    </button>
  );

  return (
      <div className="evidence" aria-live="polite">
        {loading && <p className="hint">Loading {ids.length === 1 ? 'the email' : 'emails'}…</p>}
        {!loading && failed && (
          <p className="problem" role="alert">These emails couldn’t be loaded. Check your connection and {again}</p>
        )}
        {!loading && !failed && messages?.length === 0 && (
          <p className="hint">
            These emails are no longer waiting in Found in your email. Refresh Home to see where they went. {again}
          </p>
        )}
        {!loading && !failed && !!messages?.length && (
          <>
            <p className="hint">
              {mailbox
                ? `Links open ${mailbox} in Gmail, in a new tab.`
                : 'Gmail isn’t connected, so links open whichever Google account is signed in, in a new tab.'}
            </p>
            {missing > 0 && (
              <p className="hint">
                Only {messages.length} of {ids.length} emails are still waiting. The card may be out of date; refresh
                the page. {again}
              </p>
            )}
            <ol className="evidence-list">
              {messages.map((email) => {
                const disputed = email.wordsKind !== null && email.wordsKind !== email.kind;
                const setsStatus = status !== undefined && missing === 0 && email.id === deciding;
                const searchUrl = gmailSearchUrl(email, mailbox);
                return (
                  <li key={email.id} className="evidence-item" data-deciding={setsStatus || undefined}>
                    <header>
                      <span className={`status s-${kindStatus(settledKind(email))}`}>{READS_AS[settledKind(email)]}</span>
                      {setsStatus && <span className="evidence-mark">Sets status: {STATUS_LABEL[status].toLowerCase()}</span>}
                      <time dateTime={email.iso}>{email.when}</time>
                    </header>
                    <p className="subject">{email.subject || 'No subject'}</p>
                    <p className="from">{email.from || 'Sender not recorded'}</p>
                    {email.excerpt ? (
                      <blockquote>{email.excerpt}</blockquote>
                    ) : (
                      <p className="hint">No excerpt was saved for this email. Open it in Gmail to read it.</p>
                    )}
                    {email.partial && (
                      <p className="hint">The saved excerpt is shortened. Open in Gmail for the full message.</p>
                    )}
                    {inviteDisagrees(email) && (
                      <p className="flag">
                        The text reads as {READS_AS[email.kind].toLowerCase()}, but this email carries a calendar invitation.
                      </p>
                    )}
                    {disputed && email.wordsKind && (
                      <p className="flag">
                        Word matching reads this as {READS_AS[email.wordsKind].toLowerCase()}
                        {email.phrase ? `, from “${email.phrase.replace(' * ', ' … ')}”` : ''}. izipply reads it as{' '}
                        {READS_AS[email.kind].toLowerCase()}.
                      </p>
                    )}
                    <div className="row evidence-links">
                      <a className="btn quiet" href={gmailMessageUrl(email.id, mailbox)} target="_blank" rel="noopener noreferrer">
                        Open in Gmail
                      </a>
                      {searchUrl && (
                        <a className="btn quiet" href={searchUrl} target="_blank" rel="noopener noreferrer">
                          Search Gmail
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
  );
}

/** Good news goes first, so it can't sit under a week of receipts. */
const forward = (status: Status) => status === 'interviewing' || status === 'offer';

/** From this many ready applications on, one button adds them together. */
const TOGETHER = 4;
/** Few enough that the applications under them stay in reach, and all that one button takes. */
const PREVIEW = 4;

type FoundEdits = { company?: string; role?: string; statusOverride?: EmailOutcome };

/**
 * Applications seen in the mail that aren't on the board. A row with a known company can be added at
 * once; opening it shows the emails and lets the owner correct the details first.
 */
export function FoundApplications({ found, mailbox }: { found: FoundItem[]; mailbox: string }) {
  const expansion = useListExpansion(PREVIEW);
  const [edits, setEdits] = useState<Record<string, FoundEdits>>({});
  const rows = [...found].sort((a, b) => Number(forward(b.status)) - Number(forward(a.status))).slice(0, expansion.limit('found')).map((app) => ({
    ...app,
    company: edits[app.key]?.company ?? app.company,
    role: edits[app.key]?.role ?? app.role,
    statusOverride: edits[app.key]?.statusOverride,
  }));
  const adding = useAddFound(() => undefined);
  const ignoring = useIgnore('found', (n) => plural(n, 'application'), () => undefined);
  const busy = adding.busy || ignoring.busy;
  const isSaving = (ids: string[]) => ids.some((id) => adding.saving.has(id) || ignoring.saving.has(id));
  const add = (apps: typeof rows) => adding.add(
    apps.map(({ ids, company, role, statusOverride }) => ({ ids, company: company.trim(), role: role.trim(), statusOverride })), 'the board',
  );
  const ready = rows.filter((app) => app.company.trim() && !app.disputed);

  return (
    <HomeSection id="found" title="Found in your email" count={found.length} raised
      tool={ready.length >= TOGETHER && (
        <Button variant="quiet" className="-mr-2" disabled={busy} onClick={() => add(ready)}>Add {ready.length} to your board</Button>
      )}
    >
      <HomeRows id="found-list">
        {rows.map((app) => (
          <FoundRow
            key={app.key}
            app={app}
            mailbox={mailbox}
            busy={isSaving(app.ids)}
            onEdit={(change) => setEdits((now) => ({ ...now, [app.key]: { ...now[app.key], ...change } }))}
            onAdd={() => add([app])}
            onIgnore={() => ignoring.ignore(app.ids, 1)}
          />
        ))}
      </HomeRows>
      <ShowMore listId="found-list" preview={PREVIEW} total={found.length} expanded={expansion.isExpanded('found')} onToggle={() => expansion.toggle('found')} />
    </HomeSection>
  );
}

function FoundRow({ app, mailbox, busy, onEdit, onAdd, onIgnore }: {
  app: FoundItem & FoundEdits;
  mailbox: string;
  busy: boolean;
  onEdit: (change: FoundEdits) => void;
  onAdd: () => void;
  onIgnore: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { isNew, arrived } = useNewMail(...app.ids);
  const named = !!app.company.trim();
  const status = app.statusOverride ?? app.status;
  const name = app.company || app.role || app.subject || 'Unnamed application';
  // Without a company, or with emails that disagree, the owner looks before anything can be added.
  const look = !open && (!named || app.disputed);
  return (
    <HomeRow
      name={name}
      sub={named ? app.role || `No role found: “${app.subject || 'No subject'}”` : 'No company name found'}
      arrived={arrived}
      busy={busy}
      what={<span className={`${styles.status} s-${status}`} data-forward={forward(status) || undefined}>{STATUS_LABEL[status]}</span>}
      when={<HomeWhen isNew={isNew}>{app.last}</HomeWhen>}
      note={app.disputed && (
        <p className={styles.flag}>
          {app.inviteDisagrees ? 'A calendar invite is attached to an email that doesn’t mention one. Read it before adding.' : 'Its emails say different things. Read them before adding.'}
        </p>
      )}
      act={(
        <>
          <HomeOpener open={open} panel={panel} onToggle={() => setOpen(!open)} label={`${open ? 'Close' : 'Read or rename'}: ${name}`}>
            {open ? 'Close' : app.ids.length === 1 ? 'Read email' : `Read ${app.ids.length} emails`}
          </HomeOpener>
          <Button variant="quiet" className="h-8" disabled={busy} aria-label={`Ignore ${name}`} onClick={onIgnore}>Ignore</Button>
          {look ? (
            <Button className="h-8 px-3" aria-label={`Check ${name}`} onClick={() => setOpen(true)}>Check</Button>
          ) : (
            <Button className="h-8 px-3" disabled={busy || !named} aria-label={`Add ${name} as ${STATUS_LABEL[status]}`} onClick={onAdd}>Add</Button>
          )}
        </>
      )}
      wide={open && (
        <div id={panel} className={styles.open}>
          <div className={styles.names}>
            <label className="field">
              <span>Company</span>
              <input value={app.company} onChange={(event) => onEdit({ company: event.target.value })} maxLength={200} placeholder="Example GmbH" />
            </label>
            <label className="field">
              <span>Role</span>
              <input value={app.role} onChange={(event) => onEdit({ role: event.target.value })} maxLength={300} placeholder="Product Owner" />
            </label>
            <label className="field">
              <span>Status</span>
              <select value={app.statusOverride ?? ''} disabled={busy} onChange={(event) => onEdit({
                statusOverride: EMAIL_OUTCOMES.find((outcome) => outcome === event.target.value),
              })}>
                <option value="">{STATUS_LABEL[app.status]} (suggested)</option>
                {EMAIL_OUTCOMES.map((outcome) => <option key={outcome} value={outcome}>{STATUS_LABEL[outcome]}</option>)}
              </select>
            </label>
          </div>
          <FoundEvidence key={app.ids.join('|')} ids={app.ids} mailbox={mailbox} status={app.statusOverride === undefined ? app.status : undefined} />
        </div>
      )}
    />
  );
}
