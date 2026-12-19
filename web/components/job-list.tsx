'use client';

import Link from 'next/link';
import type { Arrangement, Status } from '@shared/types';
import { ARRANGEMENT_LABEL, STATUS_LABEL, STATUSES } from '@shared/types';
import { Highlight } from '@shared-ui/ListControls';
import { ChevronRight } from 'lucide-react';
import type { Selection } from '@shared-ui/useSelection';
import { PickBox } from '@/components/bulk';
import { Button } from '@/components/ui/button';
import { addFoundAction, ignoreFoundAction } from '@/lib/actions';
import { isNoResponse } from '@/lib/no-response';
import { sourceLabel } from '@shared/list-view';

/** What a row of the list draws. The board's cards carry all of it. */
export interface ListJob {
  id: string;
  company: string;
  title: string;
  location: string;
  source: string;
  status: Status;
  /** When the owner closed it as no response, in milliseconds; null otherwise. */
  noResponseAt: number | null;
  hasReplies: boolean;
  /** Replies filed since the owner last opened the job. */
  newReplies?: number;
  /** "3 days waiting" once a wait passes the follow-up threshold, else when it was applied. */
  when: string;
  quiet: boolean;
  appliedWhen: string;
  activityWhen: string;
  salary?: string;
  arrangement?: Arrangement | null;
  tags?: string[];
  favourite?: boolean;
}

export interface ListRejection {
  key: string;
  ids: string[];
  company: string;
  role: string;
  subject: string;
  when: string;
}

interface Rows {
  query: string;
  picks: Selection;
}

/** One dense row per job, in the order the owner sorted them. Selection follows this order, not a column's. */
export function JobList<T extends ListJob>({ jobs, noResponseOpen, onNoResponseFold, withdrawnOpen, canFold, onFold, onChange, query, picks }: {
  /** Sorted, filtered; no-response and withdrawn jobs are separated here and shown last. */
  jobs: T[];
  noResponseOpen: boolean;
  /** False while a search forces the No response rows open. */
  onNoResponseFold: (open: boolean) => void;
  withdrawnOpen: boolean;
  /** False while a search forces the Withdrawn rows open. */
  canFold: boolean;
  onFold: (open: boolean) => void;
  onChange: (job: T, status: Status) => void;
} & Rows) {
  const active = jobs.filter((j) => j.status !== 'withdrawn' && !isNoResponse(j));
  const noResponse = jobs.filter(isNoResponse);
  const withdrawn = jobs.filter((j) => j.status === 'withdrawn');
  const drawn = [
    ...active,
    ...(noResponseOpen ? noResponse : []),
    ...(withdrawnOpen ? withdrawn : []),
  ];
  const picked = drawn.filter((j) => picks.has(j.id)).length;
  const all = drawn.length > 0 && picked === drawn.length;

  const row = (job: T) => {
    const name = job.company || 'Unknown company';
    const role = job.title || 'Untitled role';
    const closed = isNoResponse(job);
    const applied = !closed && job.quiet && job.status === 'applied' ? job.when : job.appliedWhen || 'Not sent';
    const meta = [
      job.arrangement ? ARRANGEMENT_LABEL[job.arrangement] : '',
      job.salary ?? '',
      ...(job.tags ?? []),
    ].filter(Boolean).join(' · ');
    return (
      <tr key={job.id} data-selected={picks.has(job.id) || undefined}>
        <td className="pick-col">
          <PickBox checked={picks.has(job.id)} label={`Select ${job.company || job.title || 'job'}`} onPick={(range) => picks.toggle(job.id, range)} />
        </td>
        <td className="col-company">
          <div className="row-name">
            <Link href={`/jobs/${job.id}`} className="row-link" aria-label={`${name}, ${role}`}>
              {job.favourite && <span className="card-star" role="img" aria-label="Favourite">★</span>}
              <Highlight text={name} query={query} />
            </Link>
            {job.hasReplies && <span className="row-flag">Replies</span>}
            {!!job.newReplies && <span className="new-reply">New reply</span>}
          </div>
          <span className="row-role"><Highlight text={role} query={query} /></span>
          {job.location && <span className="row-place row-place-mobile"><Highlight text={job.location} query={query} /></span>}
          {meta && <span className="row-place row-place-mobile"><Highlight text={meta} query={query} /></span>}
          <span className="row-when when" data-quiet={(!closed && job.quiet && job.status === 'applied') || undefined}>{applied}</span>
        </td>
        <td className="col-role">
          <Highlight text={role} query={query} />
          {job.location && <span className="row-place"><Highlight text={job.location} query={query} /></span>}
          {meta && <span className="row-place"><Highlight text={meta} query={query} /></span>}
        </td>
        <td className="col-location">
          {job.location && <Highlight text={job.location} query={query} />}
        </td>
        <td className="col-status">
          <span className={closed ? 'status-select' : `status-select s-${job.status}`}
            style={closed ? { '--s': 'var(--text-3)' } as React.CSSProperties : undefined}>
            <select
              aria-label={`Status of ${job.company || job.title || 'Untitled job'}`}
              value={closed ? 'no-response' : job.status}
              onChange={(e) => {
                if (e.target.value === 'no-response') return;
                onChange(job, e.target.value as Status);
              }}
            >
              {closed && <option value="no-response">No response</option>}
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </span>
        </td>
        <td className="col-applied">
          <span className="when" data-quiet={(!closed && job.quiet && job.status === 'applied') || undefined}>
            {applied}
          </span>
        </td>
        <td className="col-activity"><span className="when">{job.activityWhen}</span></td>
        <td className="col-source"><Highlight text={sourceLabel(job.source)} query={query} /></td>
      </tr>
    );
  };

  return (
    <div className="table-wrap">
      <table className="job-table" aria-label="Jobs">
        <thead>
          <tr>
            <th scope="col" className="pick-col">
              <PickBox
                checked={all}
                partly={picked > 0}
                label="Select all shown jobs"
                onPick={() => (all ? picks.clear() : picks.selectAll())}
              />
            </th>
            <th scope="col" className="col-company">Company</th>
            <th scope="col" className="col-role">Role</th>
            <th scope="col" className="col-location">Location</th>
            <th scope="col" className="col-status">Status</th>
            <th scope="col" className="col-applied">Applied</th>
            <th scope="col" className="col-activity">Last activity</th>
            <th scope="col" className="col-source">Source</th>
          </tr>
        </thead>
        <tbody>{active.map(row)}</tbody>
        {noResponse.length > 0 && (
          <>
            <tbody className="fold-row">
              <tr>
                <td colSpan={8}>
                  <button type="button" className="fold" aria-expanded={noResponseOpen} disabled={!canFold} onClick={() => onNoResponseFold(!noResponseOpen)}>
                    <ChevronRight className="icon" size={16} aria-hidden />
                    No response <span className="count">{noResponse.length}</span>
                  </button>
                </td>
              </tr>
            </tbody>
            {noResponseOpen && <tbody>{noResponse.map(row)}</tbody>}
          </>
        )}
        {withdrawn.length > 0 && (
          <>
            <tbody className="fold-row">
              <tr>
                <td colSpan={8}>
                  <button type="button" className="fold" aria-expanded={withdrawnOpen} disabled={!canFold} onClick={() => onFold(!withdrawnOpen)}>
                    <ChevronRight className="icon" size={16} aria-hidden />
                    Withdrawn <span className="count">{withdrawn.length}</span>
                  </button>
                </td>
              </tr>
            </tbody>
            {withdrawnOpen && <tbody>{withdrawn.map(row)}</tbody>}
          </>
        )}
      </table>
    </div>
  );
}

/** Rejections found in the mail for companies with no job yet: the list's counterpart to the board's dashed cards. */
export function FoundList({ rejections, query, picks }: { rejections: ListRejection[] } & Rows) {
  const picked = rejections.filter((r) => picks.has(r.key)).length;
  const all = rejections.length > 0 && picked === rejections.length;
  return (
    <section className="found-list" aria-labelledby="found-list-h" onKeyDown={picks.onKeyDown}>
      <h2 id="found-list-h" className="group">From your email, not on the board yet <span className="count">{rejections.length}</span></h2>
      <div className="table-wrap">
        <table className="job-table" aria-labelledby="found-list-h">
          <thead>
            <tr>
              <th scope="col" className="pick-col">
                <PickBox checked={all} partly={picked > 0} label="Select all rejections from your email" onPick={() => (all ? picks.clear() : picks.selectAll())} />
              </th>
              <th scope="col" className="col-company">Company</th>
              <th scope="col" className="col-role">Role</th>
              <th scope="col" className="col-applied">Received</th>
              <th scope="col" className="col-found-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rejections.map((r) => {
              return (
                <tr key={r.key} data-selected={picks.has(r.key) || undefined}>
                  <td className="pick-col">
                    <PickBox checked={picks.has(r.key)} label={`Select ${r.company || 'application'} from your email`} onPick={(range) => picks.toggle(r.key, range)} />
                  </td>
                  <td className="col-company">
                    <strong><Highlight text={r.company || 'Unknown company'} query={query} /></strong>
                    <span className="row-role"><Highlight text={r.role || r.subject} query={query} /></span>
                    <span className="row-when when">{r.when}</span>
                  </td>
                  <td className="col-role"><Highlight text={r.role || r.subject} query={query} /></td>
                  <td className="col-applied"><span className="when">{r.when}</span></td>
                  <td className="col-found-actions">
                    <FoundActions rejection={r} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Ignore, Add or Name it for a rejection found in the mail: one small action row, on board cards and list rows alike. */
export function FoundActions({ rejection }: { rejection: Pick<ListRejection, 'ids' | 'company' | 'role'> }) {
  const ids = rejection.ids.map((id) => <input key={id} type="hidden" name="id" value={id} />);
  return (
    <span className="found-actions">
      <form action={ignoreFoundAction}>{ids}<Button type="submit" variant="quiet" size="sm">Ignore</Button></form>
      {rejection.company ? (
        <form action={addFoundAction}>
          {ids}
          <input type="hidden" name="company" value={rejection.company} />
          <input type="hidden" name="role" value={rejection.role} />
          <Button type="submit" size="sm">Add</Button>
        </form>
      ) : (
        <Button asChild size="sm"><Link href="/#found">Name it</Link></Button>
      )}
    </span>
  );
}
