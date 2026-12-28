'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { matchesText } from '@shared/list-view';
import { FollowUpMessage } from '@/components/follow-up-message';
import { useKeptJobs } from '@/components/home-kept';
import { HomeRows } from '@/components/home-rows';
import { HomeSection } from '@/components/home-list';
import { ShowMore, useListExpansion } from '@/components/list-expansion';
import { plural, useBulkTask } from '@/components/use-bulk';
import { useListView } from '@/components/use-list-view';
import { Button } from '@/components/ui/button';
import { addActivityAction, deleteActivityAction } from '@/lib/actions';
import { bulkMarkNoResponseAction, bulkUndoNoResponseAction } from '@/lib/bulk-actions';
import { QUIET_DAYS, UNLIKELY_DAYS } from '@/lib/stages';
import type { FollowUpTemplates } from '@/lib/templates';
import styles from './waiting-jobs.module.css';

export interface WaitingJob {
  id: string;
  company: string;
  title: string;
  /** Days since it was sent, or since the last follow-up. */
  days: number;
  followedUp: boolean;
  /** The next thing planned, further ahead than Due soon looks: "Follow-up Tue 12 Jan". */
  planned: string | null;
  /** The posting's address, for the follow-up message. */
  link?: string;
}

const PREVIEW = 8;
/** The server takes this many jobs in one go. */
const CLOSE_AT_ONCE = 500;

const nameOf = (job: WaitingJob) => job.company || job.title || 'Unnamed job';
const daysLabel = (days: number) => (days === 0 ? 'Today' : plural(days, 'day'));

const SORTS = [
  { value: '', label: 'Newest first' },
  { value: 'applied-oldest', label: 'Longest wait first' },
  { value: 'company', label: 'Company A to Z' },
] as const;

/** How the lists run inside their groups. The groups themselves never move: live applications stay on top. */
function order(sort: string) {
  if (sort === 'company') return (a: WaitingJob, b: WaitingJob) => nameOf(a).localeCompare(nameOf(b), 'de') || a.days - b.days;
  return sort === 'applied-oldest' ? (a: WaitingJob, b: WaitingJob) => b.days - a.days : (a: WaitingJob, b: WaitingJob) => a.days - b.days;
}

/**
 * Every application without an answer, the live ones first: fresh, then worth a follow-up, then the ones past the
 * point where an answer is likely, folded away. Nothing here closes a job unless the owner ticks it.
 */
export function WaitingJobs({ jobs, today, remind, templates }: {
  jobs: WaitingJob[];
  today: string;
  /** The day a reminder starts on. */
  remind: string;
  templates: FollowUpTemplates;
}) {
  const { view, update, busy } = useListView('home-', 'home-waiting');
  const [query, setQuery] = useSearch(view.query, (next) => update({ query: next }), busy);
  const expansion = useListExpansion(PREVIEW);
  const kept = useKeptJobs();
  const search = useRef<HTMLInputElement>(null);

  const waiting = jobs.filter((job) => !kept.has(job.id));
  if (!waiting.length) return null;
  const searching = query.trim() !== '';
  const shown = waiting.filter((job) => matchesText(query, job.company, job.title)).sort(order(view.sort));
  const fresh = shown.filter((job) => job.days < QUIET_DAYS);
  // A job the owner planned something for is not given up on, however old.
  const quiet = shown.filter((job) => job.days >= QUIET_DAYS && (job.days <= UNLIKELY_DAYS || job.planned));
  const old = shown.filter((job) => job.days > UNLIKELY_DAYS && !job.planned);

  return (
    <HomeSection id="waiting" title="Waiting to hear" count={waiting.length} tool={(
      <div className={styles.controls}>
        <input ref={search} type="search" data-list-search value={query} placeholder="Search company or role" aria-label="Search waiting jobs" onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="Sort waiting jobs" value={SORTS.find(({ value }) => value === view.sort)?.value ?? ''}
          onChange={(event) => update({ sort: SORTS.find(({ value }) => value === event.target.value)?.value ?? '' })}>
          {SORTS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
    )}>
      {fresh.length > 0 && (
        <Group id="fresh" title="Still fresh" count={fresh.length} axis>
          <HomeRows id="fresh-list">
            {fresh.slice(0, searching ? undefined : expansion.limit('fresh')).map((job) => <WaitingRow key={job.id} job={job} today={today} remind={remind} templates={templates} />)}
          </HomeRows>
          {!searching && <ShowMore listId="fresh-list" total={fresh.length} expanded={expansion.isExpanded('fresh')} onToggle={() => expansion.toggle('fresh')} />}
        </Group>
      )}
      {quiet.length > 0 && (
        <Group id="quiet" title="Worth a follow-up" count={quiet.length} axis={!fresh.length}>
          <HomeRows id="quiet-list">
            {quiet.slice(0, searching ? undefined : expansion.limit('quiet')).map((job) => <WaitingRow key={job.id} job={job} today={today} remind={remind} templates={templates} />)}
          </HomeRows>
          {!searching && <ShowMore listId="quiet-list" total={quiet.length} expanded={expansion.isExpanded('quiet')} onToggle={() => expansion.toggle('quiet')} />}
        </Group>
      )}
      {old.length > 0 && <UnlikelyJobs jobs={old} searching={searching} />}
      {!shown.length && (
        <p className={styles.none}>
          No waiting job matches. <Button variant="quiet" className="h-8" onClick={() => { setQuery(''); search.current?.focus(); }}>Clear search</Button>
        </p>
      )}
    </HomeSection>
  );
}

/** What is typed shows at once; the address follows shortly after, so Back doesn't step through every letter. */
function useSearch(saved: string, save: (query: string) => void, busy: boolean): [string, (query: string) => void] {
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  // The address changed under it, by Back or Forward, so what was typed no longer counts.
  if (draft && draft.base !== saved) setDraft(null);
  const typed = draft?.base === saved ? draft.text : saved;
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    if (busy || typed === saved) return;
    const timer = setTimeout(() => {
      latest.current(typed);
      setDraft(null);
    }, 250);
    return () => clearTimeout(timer);
  }, [busy, typed, saved]);
  return [typed, (text) => setDraft({ text, base: saved })];
}

function Group({ id, title, count, axis, children }: { id: string; title: string; count: number; axis?: boolean; children: React.ReactNode }) {
  return (
    <div role="group" aria-labelledby={`${id}-h`}>
      <div className={styles.sub}>
        <h3 id={`${id}-h`}>{title} <span>{count}</span></h3>
        {axis && <div className={styles.axis} aria-hidden><span>{QUIET_DAYS} days</span><span>{UNLIKELY_DAYS}</span></div>}
      </div>
      {children}
    </div>
  );
}

function WaitingRow({ job, today, remind, templates }: { job: WaitingJob; today: string; remind: string; templates: FollowUpTemplates }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const { busy, run, show } = useBulkTask();
  const opener = useRef<HTMLButtonElement>(null);
  const name = nameOf(job);
  const quiet = job.days >= QUIET_DAYS && !job.planned;

  const add = (form: FormData) => {
    setProblem('');
    return run(async () => {
      try {
        const result = await addActivityAction(job.id, null, form);
        const { activityId } = result;
        if (!result.ok || !activityId) return setProblem(result.message);
        setOpen(false);
        show(`Follow-up with ${name} added.`, () => run(async () => {
          show(await deleteActivityAction(activityId) ? `Follow-up with ${name} removed.` : 'Nothing removed: that follow-up changed since.');
        }));
      } catch {
        setProblem('Didn’t save, nothing changed. Try again.');
      }
    });
  };

  return (
    <li className={styles.job} data-quiet={quiet || undefined} aria-busy={busy || undefined}>
      <div className={styles.row}>
        <div className={styles.who}><Link href={`/jobs/${job.id}`}>{name}</Link>{job.company && <span>{job.title}</span>}</div>
        {/* The number beside it says the same in words. */}
        <span className={styles.bar} aria-hidden><i style={{ width: `${Math.min(job.days / UNLIKELY_DAYS, 1) * 100}%` }} /></span>
        <span className={styles.days}>{daysLabel(job.days)}{job.followedUp && <span className="sr-only"> since you followed up</span>}</span>
        <div className={styles.act}>
          {job.planned ? <span>{job.planned}</span> : quiet ? (
            <Button ref={opener} className="h-8 px-3" aria-expanded={open} aria-label={`Follow up with ${name}`} onClick={() => setOpen(!open)}>Follow up</Button>
          ) : job.followedUp && <span aria-hidden>Followed up</span>}
        </div>
      </div>
      {open && (
        <div className={styles.message}>
          <FollowUpMessage templates={templates} values={{ company: job.company, role: job.title, link: job.link ?? '' }} talked={false} filledIn />
        </div>
      )}
      {open && (
        <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void add(new FormData(event.currentTarget)); }}>
          <input type="hidden" name="kind" value="follow-up" />
          <label><span>Remind me on</span><input type="date" name="day" defaultValue={remind} min={today} required /></label>
          <label className={styles.notes}><span>Note</span><input type="text" name="notes" placeholder="Optional" maxLength={2_000} /></label>
          <Button type="submit" className="h-8 px-3" disabled={busy}>{busy ? 'Saving…' : 'Add follow-up'}</Button>
          <Button variant="quiet" className="h-8" onClick={() => { setOpen(false); opener.current?.focus(); }}>Cancel</Button>
          {problem && <p role="alert">{problem}</p>}
        </form>
      )}
    </li>
  );
}

/** Applications past the point where an answer is likely: one line until the owner reviews them. */
function UnlikelyJobs({ jobs, searching }: { jobs: WaitingJob[]; searching: boolean }) {
  const [reviewing, setReviewing] = useState(false);
  const [all, setAll] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const { saving, run, show } = useBulkTask();
  const heading = useRef<HTMLHeadingElement>(null);
  const listed = jobs.filter((job) => !saving.has(job.id));
  const open = reviewing || searching;
  const visible = all || searching ? listed : listed.slice(0, PREVIEW);
  const chosen = listed.filter((job) => ticked.has(job.id)).map((job) => job.id);
  const spread = listed.map((job) => job.days);
  const [least, most] = [Math.min(...spread), Math.max(...spread)];

  const tick = (id: string, on: boolean) => setTicked((now) => {
    const next = new Set(now);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
  type Mark = { id: string; at: number };
  /** Undo for the jobs one press closed. What didn't save keeps its own Undo. */
  const reopen = (marks: Mark[]) => run(async () => {
    let back = 0;
    for (let from = 0; from < marks.length; from += CLOSE_AT_ONCE) {
      try {
        back += (await bulkUndoNoResponseAction(marks.slice(from, from + CLOSE_AT_ONCE))).reverted;
      } catch {
        const rest = marks.slice(from);
        show(`${back ? `${plural(back, 'job')} reopened. ` : ''}${plural(rest.length, 'job')} didn’t reopen. Try again.`, () => reopen(rest), { failed: true });
        return;
      }
    }
    show(back ? `${plural(back, 'job')} ${back === 1 ? 'is' : 'are'} waiting to hear again.` : 'Nothing moved back: those jobs changed since.');
  });
  const close = () => {
    heading.current?.focus();
    return run(async () => {
      const closed: Mark[] = [];
      for (let from = 0; from < chosen.length; from += CLOSE_AT_ONCE) {
        try {
          closed.push(...(await bulkMarkNoResponseAction(chosen.slice(from, from + CLOSE_AT_ONCE))).changed);
        } catch (error) {
          if (!closed.length) throw error;
          // What is closed is said and can be undone; the rest stays ticked for another try.
          setTicked(new Set(chosen.slice(from)));
          show(`${plural(closed.length, 'job')} closed as no response. The other ${chosen.length - from} didn’t save. Try again.`, () => reopen(closed), { failed: true });
          return;
        }
      }
      setTicked(new Set());
      if (!closed.length) return show('Nothing closed: those jobs changed since.');
      show(`${plural(closed.length, 'job')} closed as no response.`, () => reopen(closed));
    }, chosen);
  };

  if (!listed.length) return null;
  return (
    <div role="group" aria-labelledby="unlikely-h" className={styles.old}>
      <div className={styles.oldHead}>
        <h3 id="unlikely-h" ref={heading} tabIndex={-1}>Probably no answer <span>{listed.length}</span></h3>
        <span>{least === most ? `Waiting ${least} days` : `Waiting ${least} to ${most} days`}</span>
        {!searching && <Button className="h-8 px-3" aria-expanded={open} aria-controls={open ? 'unlikely-list' : undefined} aria-label={`${open ? 'Hide' : 'Review'} jobs that probably got no answer`} onClick={() => setReviewing(!open)}>{open ? 'Hide' : 'Review'}</Button>}
      </div>
      {open && (
        <>
          <p className={styles.hint}>Tick the ones to stop waiting for. A late answer still reaches you here.</p>
          <ul id="unlikely-list" className={styles.picks}>
            {visible.map((job) => (
              <li key={job.id}>
                <label>
                  <input type="checkbox" checked={ticked.has(job.id)} onChange={(event) => tick(job.id, event.target.checked)} />
                  <span><strong>{nameOf(job)}</strong> {job.company && job.title}</span>
                  <span>{daysLabel(job.days)}</span>
                </label>
              </li>
            ))}
          </ul>
          {!searching && <ShowMore listId="unlikely-list" total={listed.length} expanded={all} onToggle={() => setAll(!all)} />}
          <div className={styles.close}>
            <Button className="h-8 px-3" disabled={!chosen.length} onClick={() => { void close(); }}>{chosen.length ? `Close ${chosen.length} as no response` : 'Close as no response'}</Button>
            <Button variant="quiet" className="h-8" onClick={() => {
              const every = chosen.length === listed.length;
              // Everything ticked is on screen, so nothing is closed unseen.
              if (!every) setAll(true);
              setTicked(new Set(every ? [] : listed.map((job) => job.id)));
            }}>{chosen.length === listed.length ? 'Untick all' : `Tick all ${listed.length}`}</Button>
          </div>
        </>
      )}
    </div>
  );
}
