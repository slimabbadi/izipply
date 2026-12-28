'use client';

import { useEffect, useState } from 'react';
import { PickBox } from '@/components/bulk';
import { Button } from '@/components/ui/button';
import type { DeskQueueJob, DeskReviewRow } from '@/lib/prolife/desk-contract';
import { readReview, troubleOf, type Trouble } from '@/lib/prolife/desk-read';
import { countOf, fitLabel, nameOf, salaryOf, ticked, tickOf } from '@/lib/prolife/desk-view';
import styles from './desk.module.css';

function Contents({ row }: { row: DeskReviewRow }) {
  return (
    <details className={styles.contents}>
      <summary>What changed and what will be sent</summary>
      {row.review && <p>{row.review}</p>}
      {row.points.length > 0 && (
        <>
          <h4>Open points in your fit</h4>
          <ul className={styles.points}>
            {row.points.map((point) => (
              <li key={point.requirement}>
                <span className={styles.tag} data-tone={point.status === 'GAP' ? 'bad' : 'warn'}>{fitLabel(point)}</span>
                <span className={styles.point}>{point.requirement}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>Résumé changes</h4>
      {!row.changes ? <p>This résumé has no list of changes. Open it to see them.</p>
        : !row.changes.length ? <p>None. This is your standard résumé.</p> : row.changes.map((change, i) => (
          <div key={i} className={styles.change}>
            {change.where && <small className="hint">{change.where}</small>}
            {change.before && <p><span className={styles.muted}>Before:</span> <del>{change.before}</del></p>}
            {change.after && <p><span className={styles.muted}>After:</span> <ins>{change.after}</ins></p>}
          </div>
        ))}
      <h4>What will be sent</h4>
      <p>{['Résumé', ...row.documents].join(', ')}{row.site && ` to ${row.site}`}</p>
      {row.chosen.length > 0 && (
        <>
          <p>Answers Scout chose for you:</p>
          <ul>{row.chosen.map(([question, answer]) => <li key={question}>{question}: {answer}</li>)}</ul>
        </>
      )}
    </details>
  );
}

function Row({ row, checked, onTick, onOpen }: { row: DeskReviewRow; checked: boolean; onTick: () => void; onOpen: () => void }) {
  const { company, role } = nameOf(row.title);
  const from = row.salary?.scout ? row.salary.listed ? 'from their range' : 'market estimate' : '';
  return (
    <li className={styles.candidate}>
      <PickBox checked={checked} label={`Tick ${row.title}`} onPick={onTick} />
      <div className={styles.candidateBody}>
        <div className={styles.candidateHead}>
          <div>
            <h3>{company || role}</h3>
            <p className={styles.muted}>{[company && role, row.location].filter(Boolean).join(', ')}</p>
          </div>
          <Button size="sm" aria-label={`Open ${row.title}`} onClick={onOpen}>Open</Button>
        </div>
        <dl className={styles.facts}>
          <div><dt>Hard fit</dt><dd>{row.hard === null ? 'Unknown' : `${Math.round(row.hard)}%`}</dd></div>
          <div><dt>Salary</dt><dd>{salaryOf(row)}{from && <small className="hint"> {from}</small>}</dd></div>
          <div><dt>Résumé</dt><dd>{row.changes ? countOf(row.changes.length, 'change') : 'Unknown'}</dd></div>
        </dl>
        <p className={styles.flags}>
          {row.warnings.length ? row.warnings.map((warning) => <span key={warning} className={styles.tag} data-tone="warn">{warning}</span>)
            : <span className={styles.tag} data-tone="good">No warnings</span>}
        </p>
        <Contents row={row} />
      </div>
    </li>
  );
}

/**
 * Every résumé waiting for approval, to tick and approve together. Nothing is ticked at first. The page keeps the
 * ticks, so opening one application and coming back loses none.
 */
export function DeskBatch({ queue, old, ticks, onTicks, onOpen, onApprove, onLater }: {
  /** Read again whenever the page has a new queue, so a warning is never older than the queue beside it. */
  queue: DeskQueueJob[];
  /** The queue couldn't be read again, so nothing can be approved from what is shown. */
  old: boolean;
  ticks: ReadonlySet<string>;
  onTicks: (ticks: ReadonlySet<string>) => void;
  onOpen: (id: number) => void;
  onApprove: (rows: DeskReviewRow[]) => void;
  /** Approves without submitting. */
  onLater: (rows: DeskReviewRow[]) => void;
}) {
  const [rows, setRows] = useState<DeskReviewRow[] | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    readReview(stop.signal).then((found) => {
      setRows(found);
      setTrouble(null);
    }).catch((error: unknown) => {
      if (!stop.signal.aborted) setTrouble(troubleOf(error));
    });
    return () => stop.abort();
  }, [queue, tries]);

  const picked = ticked(rows ?? [], ticks);
  const clear = (rows ?? []).filter((row) => !row.warnings.length);
  const toggle = (row: DeskReviewRow) => {
    const next = new Set(picked.map(tickOf));
    if (!next.delete(tickOf(row))) next.add(tickOf(row));
    onTicks(next);
  };
  return (
    <section className={styles.listing} aria-labelledby="desk-batch-h">
      <h2 id="desk-batch-h">Ready to approve</h2>
      <p className={styles.muted}>Tick the ones you trust and approve them together. Open the ones you want to check yourself.</p>
      {trouble && (
        <div className={styles.away}>
          <p role="alert">{rows ? 'This list may be out of date.' : 'This list couldn’t be loaded.'} {trouble.text}</p>
          <Button size="sm" onClick={() => setTries(tries + 1)}>Try again</Button>
        </div>
      )}
      {!rows && !trouble && <p className="hint" role="status">Loading…</p>}
      {rows && rows.length > 0 && (
        <>
          <ul className="list">
            {rows.map((row) => (
              <Row key={tickOf(row)} row={row} checked={ticks.has(tickOf(row))} onTick={() => toggle(row)} onOpen={() => onOpen(row.id)} />
            ))}
          </ul>
          <div className={`${styles.tray} ${styles.approve}`}>
            <span role="status">{picked.length} of {rows.length} ticked</span>
            {clear.length > 0 && (
              <Button onClick={() => onTicks(new Set([...picked, ...clear].map(tickOf)))}>
                {clear.length === 1 ? 'Tick the one without warnings' : `Tick all ${clear.length} without warnings`}
              </Button>
            )}
            <Button disabled={!picked.length || !!trouble || old} onClick={() => onLater(picked)}>Approve, submit later</Button>
            <Button variant="primary" disabled={!picked.length || !!trouble || old} onClick={() => onApprove(picked)}>
              {picked.length > 1 ? `Approve and apply to ${picked.length}` : 'Approve and apply'}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
