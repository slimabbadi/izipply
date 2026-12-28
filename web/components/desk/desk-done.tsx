'use client';

import { useState } from 'react';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { shortDate } from '@/lib/dates';
import type { DeskQueueJob } from '@/lib/prolife/desk-contract';
import { money, nameOf, stateLabel, VIEW_LABEL, VIEW_TEXT } from '@/lib/prolife/desk-view';
import styles from './desk.module.css';

const LAYOUT_KEY = 'izipply:desk-done';
const LAYOUTS = [['list', 'List'], ['grid', 'Grid']] as const;
/** The shared status colours. Anything else finished stays gray. */
const TONE: Record<string, string> = { submitted: 's-applied', ineligible: 's-rejected' };

const initials = (name: string) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();

function facts(job: DeskQueueJob): string {
  // Scout usually ends the location with the work mode already.
  const mode = job.workMode && !job.location.toLowerCase().includes(job.workMode.toLowerCase()) ? job.workMode : '';
  const salary = job.listed || (job.salary?.value ? `Asked ${money(job.salary.value)}` : '');
  return [job.location || 'Location not stated', mode, salary].filter(Boolean).join(' · ');
}

function Entry({ job, onOpen }: { job: DeskQueueJob; onOpen: (id: number) => void }) {
  const { company, role } = nameOf(job.title);
  const sent = job.state === 'submitted' && job.sentAt ? `Sent ${shortDate(new Date(job.sentAt))}` : '';
  const fit = job.fit === null ? '' : `Fit ${Math.round(job.fit)}%`;
  return (
    <li>
      <button type="button" className={styles.doneEntry} onClick={() => onOpen(job.id)}>
        <span className={styles.tile} aria-hidden="true">{initials(company || role)}</span>
        <span className={styles.who}>
          {company && <span className={styles.company}>{company}</span>}
          <span className={styles.role}>{role}</span>
          <span className={styles.muted}>{facts(job)}</span>
          {job.language && <span className={styles.muted}>Language: {job.language}</span>}
        </span>
        <span className={`status ${TONE[job.state] ?? 's-saved'} ${styles.chip}`}>{stateLabel(job)}</span>
        <span className={styles.when}>{[sent, fit].filter(Boolean).join(' · ')}</span>
      </button>
    </li>
  );
}

/** Finished applications, as a list or a grid. The choice is this browser's. */
export function DeskDone({ jobs, onOpen }: { jobs: DeskQueueJob[]; onOpen: (id: number) => void }) {
  // The desk draws this only after reading the queue in the browser, never on the server.
  const [layout, setLayout] = useState(() => readStorage('local', LAYOUT_KEY) === 'grid' ? 'grid' : 'list');
  return (
    <section className={`${styles.listing} ${styles.done}`} aria-labelledby="desk-done-h">
      <div className={styles.doneHead}>
        <h2 id="desk-done-h">{VIEW_LABEL.done}</h2>
        <div className="segmented" role="group" aria-label="View">
          {LAYOUTS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={layout === value} onClick={() => { setLayout(value); writeStorage('local', LAYOUT_KEY, value); }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.muted}>{jobs.length ? VIEW_TEXT.done.some : VIEW_TEXT.done.none}</p>
      {jobs.length > 0 && (
        <ul className={layout === 'grid' ? styles.grid : `list ${styles.rows}`}>
          {jobs.map((job) => <Entry key={job.id} job={job} onOpen={onOpen} />)}
        </ul>
      )}
    </section>
  );
}
