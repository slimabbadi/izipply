'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DeskJob } from '@/lib/prolife/desk-contract';
import { DESK_API, readPage, troubleOf, type Trouble } from '@/lib/prolife/desk-read';
import { noResume } from '@/lib/prolife/desk-view';
import styles from './desk.module.css';

/** No application document is this long. It ends the loop if the desk never says "no more pages". */
const MAX_PAGES = 40;

/**
 * The pages of one document, one after the other. A page that fails says so in its place: a résumé that just
 * looked shorter could be approved unread.
 */
function Pages({ path, label, dark }: { path: string; label: string; dark: boolean }) {
  const [pages, setPages] = useState<string[]>([]);
  const [state, setState] = useState<'loading' | 'done' | 'long' | Trouble>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    const urls: string[] = [];
    const load = async () => {
      setPages([]);
      setState('loading');
      for (let page = 0; page < MAX_PAGES; page++) {
        const image = await readPage(path, page, dark, stop.signal);
        if (stop.signal.aborted) return;
        if (!image) return setState('done');
        urls.push(URL.createObjectURL(image));
        setPages([...urls]);
      }
      setState('long');
    };
    load().catch((error: unknown) => {
      if (!stop.signal.aborted) setState(troubleOf(error));
    });
    return () => {
      stop.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [path, dark, attempt]);
  return (
    <div className={styles.pages} aria-busy={state === 'loading'}>
      {pages.map((url, page) => (
        <img key={url} src={url} alt={`${label}, page ${page + 1}`} />
      ))}
      {state === 'loading' && <p className="hint" role="status">Loading page {pages.length + 1}…</p>}
      {state === 'done' && !pages.length && <p className="hint">This document has no pages.</p>}
      {state === 'long' && <p className="hint">Only the first {MAX_PAGES} pages are shown here. Open the PDF for the rest.</p>}
      {typeof state === 'object' && (
        <div className={styles.pageTrouble}>
          <p className="problem" role="alert">Page {pages.length + 1} couldn’t be loaded. {state.text}</p>
          <Button onClick={() => setAttempt((n) => n + 1)}>Load again</Button>
        </div>
      )}
    </div>
  );
}

/** The résumé with its changes marked or clean, and each attachment, beside the application it belongs to. */
export function DeskDocument({ job, dark, onDark }: { job: DeskJob; dark: boolean; onDark: (dark: boolean) => void }) {
  const documents = [
    { path: `changes/${job.id}`, label: 'Changes', name: 'Résumé with changes' },
    { path: `clean/${job.id}`, label: 'Clean résumé', name: 'Clean résumé' },
    ...(job.form?.attachments ?? []).map((label, i) => ({ path: `attachment${i}/${job.id}`, label, name: label })),
  ];
  const [chosen, setChosen] = useState(0);
  const at = Math.min(chosen, documents.length - 1);
  const document = documents[at]!;
  const missing = !job.pdf && at < 2;
  return (
    <>
      <div className={styles.bar}>
        <div className={styles.tabs} role="group" aria-label="Documents">
          {documents.map(({ path, label }, i) => (
            <button key={path} type="button" aria-pressed={i === at} onClick={() => setChosen(i)}>{label}</button>
          ))}
        </div>
        {!missing && (
          <div className={styles.tools}>
            <Button variant="quiet" size="sm" aria-pressed={dark} className={styles.toggle} onClick={() => onDark(!dark)}>Dark pages</Button>
            <Button variant="quiet" size="sm" asChild>
              <a href={`${DESK_API}/${document.path}`} target="_blank" rel="noreferrer">Open PDF<ExternalLink aria-hidden /></a>
            </Button>
          </div>
        )}
      </div>
      <div className={styles.scroll} key={document.path}>
        {missing
          ? <p className={styles.none}>{noResume(job.state)}</p>
          // A new version of the application is a new document.
          : <Pages key={`${document.path}@${job.version}`} path={document.path} label={document.name} dark={dark} />}
      </div>
    </>
  );
}
