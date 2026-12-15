'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { DETAIL_LIMITS, sanitizeItems } from '@shared/job-details';
import { parsePostingSections } from '@shared/posting-sections';
import { launch } from '@shared/tasks';
import type { PostingDetails } from '@shared/types';
import { JobPanel } from '@/components/job-panel';
import { useNotice } from '@/components/notice';
import { useSaveDetails } from '@/components/use-save-details';
import { saveJobDetailsAction } from '@/lib/actions';
import { SAVE_FAILED } from '@/lib/keep-draft';
import styles from './job-detail.module.css';

const LISTS = [
  { key: 'requirements', title: 'Requirements', one: 'requirement' },
  { key: 'tasks', title: 'Tasks and responsibilities', one: 'task' },
] as const;

type ListKey = (typeof LISTS)[number]['key'];
type Lists = Record<ListKey, string[]>;

const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

const pick = (lists: Lists, keys: ListKey[]): PostingDetails => Object.fromEntries(keys.map((key) => [key, lists[key]]));

/**
 * What the posting asks for and what the work is, as two lists the owner can correct. Parsing the
 * posting fills empty lists at once; where something is already listed it shows what it found first.
 */
export function JobRequirements({ jobId, requirements, tasks, posting }: {
  jobId: string;
  requirements: string[];
  tasks: string[];
  /** The posting text kept with this job, or '' when none is. */
  posting: string;
}) {
  const lists: Lists = { requirements, tasks };
  const { busy, problem, setProblem, save } = useSaveDetails(jobId);
  const show = useNotice();
  const [found, setFound] = useState<Lists | null>(null);

  /** Saves a change that adds or removes several items, and offers to put the lists back. */
  const apply = (change: PostingDetails, said: string, done?: () => void) => {
    const keys = Object.keys(change) as ListKey[];
    const before = pick(lists, keys);
    save(change, before, (stored) => {
      done?.();
      show(said, () => launch('undoing a change to requirements and tasks', async () => {
        try {
          // Refused if the lists changed since, so an undo never takes back a later edit.
          const result = await saveJobDetailsAction(jobId, before, stored);
          if (!result.ok) show(result.message, undefined, { failed: true });
        } catch (error) {
          console.error(error);
          show(SAVE_FAILED, undefined, { failed: true });
        }
      }));
    });
  };

  /** Saves the lists that `next` changes; `empty` is what to say when it changes none. */
  const take = (next: Lists, empty: string) => {
    const keys = LISTS.map(({ key }) => key).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(lists[key]));
    if (!keys.length) {
      setFound(null);
      setProblem(empty);
      return;
    }
    apply(pick(next, keys), 'Updated from the posting text.', () => setFound(null));
  };

  const parse = () => {
    setProblem(null);
    const parsed = parsePostingSections(posting);
    if (!parsed.requirements.length && !parsed.tasks.length) {
      setFound(null);
      setProblem('No requirements or tasks headings were found in the posting text. Add them by hand below.');
    } else if (requirements.length || tasks.length) {
      setFound(parsed);
    } else {
      take(parsed, '');
    }
  };

  /** Adds what isn't listed yet, or swaps in the found list. A list the parse found nothing for is left alone. */
  const merged = (incoming: Lists, how: 'add' | 'replace'): Lists => {
    const next = (key: ListKey) => !incoming[key].length
      ? lists[key]
      : how === 'replace' ? incoming[key] : sanitizeItems([...lists[key], ...incoming[key]]);
    return { requirements: next('requirements'), tasks: next('tasks') };
  };

  return (
    <JobPanel
      name="requirements"
      title="Requirements and tasks"
      defaultOpen={requirements.length > 0 || tasks.length > 0}
      actions={(openPanel) => posting.trim() && (
        <button
          type="button"
          className={`btn quiet ${styles.tool}`}
          disabled={busy}
          onClick={() => {
            openPanel();
            parse();
          }}
        >
          Parse from posting text
        </button>
      )}
    >
      {problem && <p role="alert" className="problem">{problem}</p>}

      {found && (
        <div className={styles.parsed} role="group" aria-label="Found in the posting text">
          <p>
            Found {counted(found.requirements.length, 'requirement')} and {counted(found.tasks.length, 'task')} in the
            posting text. Add the ones you don’t have yet, or replace your lists with these. A list nothing was found
            for stays as it is.
          </p>
          <div className={styles.well}>
            {LISTS.map(({ key, title }) => found[key].length > 0 && (
              <div key={key}>
                <h3 className={styles.subtitle}>{title}</h3>
                <ul>{found[key].map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            ))}
          </div>
          <div className={styles.actions}>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => setFound(null)}>Cancel</button>
            <button type="button" className="btn" disabled={busy} onClick={() => take(merged(found, 'replace'), 'Your lists already match the posting text.')}>Replace lists</button>
            <button type="button" className="btn" disabled={busy} onClick={() => take(merged(found, 'add'), 'Everything found is already listed.')}>Add new ones</button>
          </div>
        </div>
      )}

      <div className={styles.lists}>
        {LISTS.map(({ key, title, one }) => (
          <DetailList
            key={key}
            title={title}
            one={one}
            items={lists[key]}
            busy={busy}
            save={(next, done) => save({ [key]: next }, { [key]: lists[key] }, done)}
            remove={(next, said, done) => apply({ [key]: next }, said, done)}
          />
        ))}
      </div>
    </JobPanel>
  );
}

function DetailList({ title, one, items, busy, save, remove }: {
  title: string;
  one: string;
  items: string[];
  busy: boolean;
  save: (next: string[], done: () => void) => void;
  remove: (next: string[], said: string, done: () => void) => void;
}) {
  const [added, setAdded] = useState('');
  const [edit, setEdit] = useState<{ index: number; text: string } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  /** Where focus goes once the list has redrawn: an item's edit button, or the add field. */
  const focus = useRef<number | 'add' | null>(null);

  useEffect(() => {
    const target = focus.current;
    if (target === null || busy || edit) return;
    focus.current = null;
    const button = target === 'add' ? undefined : editButtons.current.get(Math.min(target, items.length - 1));
    (button ?? input.current)?.focus();
  }, [items, busy, edit]);

  /** The list as it would be stored, or null when the cleaning would drop one of its items. */
  const whole = (next: string[]) => {
    const clean = sanitizeItems(next);
    if (clean.length === next.length) return clean;
    setRefused(`That ${one} is already listed, or has no words in it.`);
    return null;
  };

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !added.trim()) return;
    setRefused(null);
    const next = whole([...items, added]);
    const sent = added;
    if (next) {
      save(next, () => {
        // Text typed while the save was in flight stays.
        setAdded((current) => (current === sent ? '' : current));
        focus.current = 'add';
      });
    }
  };

  const commit = () => {
    if (!edit || busy) return;
    setRefused(null);
    const next = whole(items.map((item, index) => (index === edit.index ? edit.text : item)));
    if (next) {
      save(next, () => {
        focus.current = edit.index;
        setEdit(null);
      });
    }
  };

  const cancel = () => {
    if (!edit) return;
    focus.current = edit.index;
    setRefused(null);
    setEdit(null);
  };

  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') cancel();
    else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commit();
    }
  };

  return (
    <div className={styles.list}>
      <h3 className={styles.subtitle} id={`${id}-title`}>
        {title} <span className="count">{items.length}</span>
      </h3>
      {items.length > 0 ? (
        <ul className={styles.items} aria-labelledby={`${id}-title`}>
          {items.map((item, index) => (
            <li key={item} className={styles.item}>
              {edit?.index === index ? (
                <div className={styles.itemEdit}>
                  <textarea
                    autoFocus
                    rows={3}
                    aria-label={`Edit ${one} ${index + 1}`}
                    value={edit.text}
                    maxLength={DETAIL_LIMITS.item}
                    disabled={busy}
                    onChange={(event) => setEdit({ index, text: event.target.value })}
                    onKeyDown={keys}
                  />
                  <div className={styles.actions}>
                    <button type="button" className="btn quiet" disabled={busy} onClick={cancel}>Cancel</button>
                    <button type="button" className="btn" disabled={busy || !edit.text.trim()} onClick={commit}>Save {one}</button>
                  </div>
                </div>
              ) : (
                <>
                  <p>{item}</p>
                  <div className={styles.itemActions}>
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={`Edit ${one} ${index + 1}`}
                      disabled={busy}
                      ref={(element) => {
                        if (element) editButtons.current.set(index, element);
                        else editButtons.current.delete(index);
                      }}
                      onClick={() => { setRefused(null); setEdit({ index, text: item }); }}
                    >
                      <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3 13 5.5 6 12.5l-3 .5.5-3z" /></svg>
                    </button>
                    <button
                      type="button"
                      className={styles.iconButton}
                      data-destructive
                      aria-label={`Remove ${one} ${index + 1}`}
                      disabled={busy || !!edit}
                      onClick={() => remove(items.filter((_, at) => at !== index), `Removed a ${one}.`, () => { focus.current = index; })}
                    >
                      <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" /></svg>
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>No {one}s listed yet.</p>
      )}
      {refused && <p role="alert" className="problem">{refused}</p>}
      {items.length < DETAIL_LIMITS.items ? (
        <form className={styles.add} onSubmit={add}>
          <input
            ref={input}
            type="text"
            aria-label={`New ${one}`}
            placeholder={`Add a ${one}`}
            value={added}
            maxLength={DETAIL_LIMITS.item}
            onChange={(event) => setAdded(event.target.value)}
          />
          <button type="submit" className="btn" aria-label={`Add ${one}`} disabled={busy || !added.trim()}>Add</button>
        </form>
      ) : (
        <p className="hint">This list is full at {DETAIL_LIMITS.items}. Remove one to add another.</p>
      )}
    </div>
  );
}
