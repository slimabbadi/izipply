'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { FormEvent } from 'react';
import { Icon } from '@shared-ui/icons';
import type { FormResult } from '@/lib/actions';
import {
  addEffortEntryAction, deleteEffortEntryAction, downloadEffortsCsvAction, saveEffortEntryAction,
} from '@/lib/actions';
import { EFFORT_KINDS, EFFORT_KIND_LABEL } from '@/lib/effort-kind';
import type { EffortKind } from '@/lib/effort-kind';
import { CALENDAR_MAX_DATE, CALENDAR_MIN_DATE } from '@/lib/calendar-view';
import {
  EFFORT_LANGUAGES, effortRangeLabel, effortTexts, effortsHref,
} from '@/lib/efforts-report';
import type { EffortDisplayRow, EffortEntryValue, EffortParams } from '@/lib/efforts-report';
import styles from './efforts-report.module.css';

const SAVE_FAILED = 'That didn’t save. Check your connection and try again.';
const DELETE_FAILED = 'That didn’t delete. Check your connection and try again.';
const CSV_FAILED = 'The CSV couldn’t be downloaded. Check your connection and try again.';

type DialogState =
  | { kind: 'add' }
  | { kind: 'edit'; entry: EffortEntryValue }
  | { kind: 'delete'; entryId: string; employer: string; date: string }
  | null;

export function EffortsReport({ params, today, rows }: {
  params: EffortParams;
  /** Today in the owner's calendar, as 2026-12-14. */
  today: string;
  rows: EffortDisplayRow[];
}) {
  const text = effortTexts(params.lang);
  const [name, setName] = useState('');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [csvError, setCsvError] = useState('');
  const [csvBusy, startCsv] = useTransition();
  const close = () => setDialog(null);
  const initialDay = today < params.from ? params.from : today > params.to ? params.to : today;

  // A new range or language is a new report; a dialog left open on the old one closes.
  useEffect(() => {
    setDialog(null);
  }, [params.from, params.to, params.lang]);

  const downloadCsv = () => {
    if (csvBusy) return;
    setCsvError('');
    startCsv(async () => {
      try {
        const result = await downloadEffortsCsvAction({ from: params.from, to: params.to, lang: params.lang });
        if ('message' in result) {
          setCsvError(result.message);
          return;
        }
        const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = result.fileName;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        setCsvError(CSV_FAILED);
      }
    });
  };

  return (
    <div className={`content ${styles.page}`}>
      <section className={`${styles.controls} ${styles.screenOnly}`} aria-label="Report controls">
        <div className={styles.rangeForms}>
          <form className={styles.rangeForm} method="get" action="/analytics/efforts" aria-label="Choose a month">
            <input type="hidden" name="lang" value={params.lang} />
            <label className={`field ${styles.dateField}`}>
              <span>Month</span>
              <input
                type="month"
                name="month"
                defaultValue={params.month || params.from.slice(0, 7)}
                min="1900-01"
                max="2199-12"
              />
            </label>
            <button type="submit" className="btn">Show month</button>
          </form>
          <form
            key={`${params.from}:${params.to}`}
            className={styles.rangeForm}
            method="get"
            action="/analytics/efforts"
            aria-label="Choose a date range"
          >
            <input type="hidden" name="lang" value={params.lang} />
            <label className={`field ${styles.dateField}`}>
              <span>From</span>
              <input type="date" name="from" defaultValue={params.from} min={CALENDAR_MIN_DATE} max={CALENDAR_MAX_DATE} />
            </label>
            <label className={`field ${styles.dateField}`}>
              <span>To</span>
              <input type="date" name="to" defaultValue={params.to} min={CALENDAR_MIN_DATE} max={CALENDAR_MAX_DATE} />
            </label>
            <button type="submit" className="btn">Show range</button>
          </form>
        </div>

        <div className={styles.toolbar}>
          <nav className={styles.languages} aria-label="Sheet language">
            {EFFORT_LANGUAGES.map((lang) => (
              <Link key={lang} href={effortsHref(params, lang)} aria-current={params.lang === lang ? 'true' : undefined}>
                {lang === 'de' ? 'Deutsch' : 'English'}
              </Link>
            ))}
          </nav>
          <label className={`field ${styles.nameField}`}>
            <span>Name on the printout</span>
            <input
              type="text"
              value={name}
              maxLength={120}
              placeholder="Your name"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className={styles.actions}>
            <button type="button" className="btn" onClick={() => setDialog({ kind: 'add' })}>
              <Icon name="plus" />Add entry
            </button>
            <button type="button" className="btn primary" onClick={() => window.print()}>
              Print or save as PDF
            </button>
            <button type="button" className="btn" disabled={csvBusy} onClick={downloadCsv}>
              {csvBusy ? 'Downloading…' : 'Download CSV'}
            </button>
          </div>
        </div>
        {csvError && <p role="alert" className="problem">{csvError}</p>}
      </section>

      <p className={`${styles.note} ${styles.screenOnly}`}>
        These are your own records; ask your adviser how many efforts and which form they need, and izipply never submits anything.
      </p>

      <section className={styles.sheet} aria-labelledby="efforts-sheet-title" lang={params.lang}>
        <header className={styles.sheetHead}>
          <div>
            <h2 id="efforts-sheet-title" className={styles.sheetTitle}>{text.sheetTitle}</h2>
            <p className={styles.sheetMeta}>{text.period}: {effortRangeLabel(params, params.lang)}</p>
          </div>
          <p className={styles.sheetName}>
            <span>{text.name}:</span>
            {name.trim() ? <strong>{name.trim()}</strong> : <span className={styles.nameBlank} aria-hidden="true" />}
          </p>
        </header>

        <div className={styles.tableWrap} role="group" aria-label={`${text.sheetTitle} table`} tabIndex={0}>
          <table className={styles.table}>
            <thead className={styles.thead}>
              <tr>
                <th scope="col">{text.columns.day}</th>
                <th scope="col">{text.columns.employer}</th>
                <th scope="col">{text.columns.position}</th>
                <th scope="col">{text.columns.place}</th>
                <th scope="col">{text.columns.how}</th>
                <th scope="col">{text.columns.result}</th>
                <th scope="col" className={styles.actionsCell}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className={styles.tbody}>
              {rows.map((row) => (
                <tr key={row.key} className={styles.tr}>
                  <td className={styles.dateCell} data-label={text.columns.day}>{row.date}</td>
                  <td className={styles.employerCell} data-label={text.columns.employer}>{row.employer}</td>
                  <td data-label={text.columns.position}>{row.position}</td>
                  <td data-label={text.columns.place}>{row.place}</td>
                  <td data-label={text.columns.how}>{row.how}</td>
                  <td data-label={text.columns.result}>{row.result}</td>
                  <td className={`${styles.actionsCell} ${styles.screenOnly}`}>
                    {row.entry && (
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className="btn quiet"
                          aria-label={`Edit ${row.employer}`}
                          onClick={() => setDialog({ kind: 'edit', entry: row.entry! })}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn quiet danger"
                          aria-label={`Delete ${row.employer}`}
                          onClick={() => setDialog({
                            kind: 'delete', entryId: row.entry!.id, employer: row.employer, date: row.date,
                          })}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className={styles.tfoot}>
              <tr className={styles.totalRow}>
                <th scope="row" colSpan={5}>{text.total}</th>
                <td className={styles.total}>{rows.length}</td>
                <td className={styles.actionsCell} aria-hidden="true" />
              </tr>
            </tfoot>
          </table>
        </div>
        {rows.length === 0 && (
          <p className={`${styles.emptyNote} ${styles.screenOnly}`}>
            No efforts in this range yet. Add your own entry or choose another range.
          </p>
        )}
      </section>

      {dialog?.kind === 'add' && (
        <Dialog labelledBy="effort-form-title" onClose={close}>
          <EntryDialog
            key="add"
            titleId="effort-form-title"
            initialDay={initialDay}
            onClose={close}
            onSaved={close}
          />
        </Dialog>
      )}

      {dialog?.kind === 'edit' && (
        <Dialog labelledBy="effort-form-title" onClose={close}>
          <EntryDialog
            key={`edit-${dialog.entry.id}`}
            titleId="effort-form-title"
            initialDay={dialog.entry.day}
            entry={dialog.entry}
            onClose={close}
            onSaved={close}
          />
        </Dialog>
      )}

      {dialog?.kind === 'delete' && (
        <Dialog labelledBy="effort-delete-title" onClose={close}>
          <DeleteDialog
            titleId="effort-delete-title"
            entryId={dialog.entryId}
            employer={dialog.employer}
            date={dialog.date}
            onClose={close}
          />
        </Dialog>
      )}
    </div>
  );
}

function Dialog({ labelledBy, onClose, children }: {
  labelledBy: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      if (element.open) element.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.dialogBody}>{children}</div>
    </dialog>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn quiet" aria-label="Close" onClick={onClick}>
      <span aria-hidden="true">×</span>
    </button>
  );
}

function EntryDialog({ titleId, initialDay, entry, onClose, onSaved }: {
  titleId: string;
  initialDay: string;
  entry?: EffortEntryValue;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!entry;
  const [day, setDay] = useState(entry?.day ?? initialDay);
  const [employer, setEmployer] = useState(entry?.employer ?? '');
  const [position, setPosition] = useState(entry?.position ?? '');
  const [kind, setKind] = useState<EffortKind>(entry?.kind ?? 'application');
  const [result, setResult] = useState(entry?.result ?? '');
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const saving = useRef(false);
  const errorId = useId();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving.current) return;
    setError('');
    const data = new FormData();
    data.set('day', day);
    data.set('employer', employer);
    data.set('position', position);
    data.set('kind', kind);
    data.set('result', result);

    saving.current = true;
    start(async () => {
      try {
        const outcome: FormResult = entry
          ? await saveEffortEntryAction(entry.id, null, data)
          : await addEffortEntryAction(null, data);
        if (outcome.message === (editing ? 'Saved.' : 'Added.')) onSaved();
        else setError(outcome.message);
      } catch {
        setError(SAVE_FAILED);
      } finally {
        saving.current = false;
      }
    });
  };

  return (
    <>
      <div className={styles.dialogHead}>
        <h2 id={titleId} className={styles.dialogTitle}>{editing ? 'Edit entry' : 'Add entry'}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.formRow}>
          <label className="field">
            <span>Date</span>
            <input
              type="date"
              name="day"
              value={day}
              min={CALENDAR_MIN_DATE}
              max={CALENDAR_MAX_DATE}
              aria-required="true"
              onChange={(event) => {
                setDay(event.target.value);
                setError('');
              }}
            />
          </label>
          <label className="field">
            <span>Kind</span>
            <select
              name="kind"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as EffortKind);
                setError('');
              }}
            >
              {EFFORT_KINDS.map((option) => (
                <option key={option} value={option}>{EFFORT_KIND_LABEL[option]}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="field">
          <span>Employer</span>
          <input
            type="text"
            name="employer"
            value={employer}
            maxLength={200}
            placeholder="Acme GmbH"
            aria-required="true"
            onChange={(event) => {
              setEmployer(event.target.value);
              setError('');
            }}
          />
        </label>

        <label className="field">
          <span>Position</span>
          <input
            type="text"
            name="position"
            value={position}
            maxLength={200}
            placeholder="Senior Frontend Engineer"
            onChange={(event) => {
              setPosition(event.target.value);
              setError('');
            }}
          />
        </label>

        <label className="field">
          <span>Result</span>
          <input
            type="text"
            name="result"
            value={result}
            maxLength={200}
            placeholder="No answer, interview, rejection…"
            onChange={(event) => {
              setResult(event.target.value);
              setError('');
            }}
          />
        </label>

        {error && <p id={errorId} role="alert" className="problem">{error}</p>}
        <div className={styles.dialogFoot}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add entry'}
          </button>
        </div>
      </form>
    </>
  );
}

function DeleteDialog({ titleId, entryId, employer, date, onClose }: {
  titleId: string;
  entryId: string;
  employer: string;
  date: string;
  onClose: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const acting = useRef(false);

  const remove = () => {
    if (acting.current) return;
    acting.current = true;
    start(async () => {
      setError('');
      try {
        const deleted = await deleteEffortEntryAction(entryId);
        if (deleted) onClose();
        else setError('That effort entry is no longer in your report.');
      } catch {
        setError(DELETE_FAILED);
      } finally {
        acting.current = false;
      }
    });
  };

  return (
    <>
      <div className={styles.dialogHead}>
        <h2 id={titleId} className={styles.dialogTitle}>Delete entry</h2>
        <CloseButton onClick={onClose} />
      </div>
      <p className={styles.confirmText}>Delete “{employer}” ({date})? You can’t undo this.</p>
      {error && <p role="alert" className="problem">{error}</p>}
      <div className={styles.dialogFoot}>
        <button data-autofocus type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn danger" disabled={busy} onClick={remove}>
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </>
  );
}
