'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DETAIL_LIMITS, sanitizeCompanyMeta } from '@shared/job-details';
import type { CompanyMeta } from '@shared/types';
import { ExtensionLink } from '@/components/extension-link';
import { JobPanel } from '@/components/job-panel';
import { useSaveDetails } from '@/components/use-save-details';
import styles from './job-detail.module.css';

type Key = keyof CompanyMeta;

/** The short facts, in the order they are read. The description is prose and sits apart. */
const FACTS: [Exclude<Key, 'description'>, string][] = [
  ['website', 'Website'],
  ['industry', 'Industry'],
  ['size', 'Company size'],
  ['workMode', 'Work mode'],
  ['employmentType', 'Employment type'],
  ['salary', 'Salary range'],
];

/** What is known about the company and the terms, read at a glance and corrected in place. */
export function JobCompany({ jobId, companyMeta }: { jobId: string; companyMeta: CompanyMeta }) {
  // Cleaned again here: the website becomes a link.
  const meta = sanitizeCompanyMeta(companyMeta);
  const known = Object.keys(meta).length > 0;
  const { busy, problem, setProblem, save } = useSaveDetails(jobId);
  /** Null while reading. `seen` is what the form was opened on. */
  const [editing, setEditing] = useState<{ draft: CompanyMeta; seen: CompanyMeta } | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const open = !!editing;

  useEffect(() => {
    if (open) first.current?.focus();
    else if (wasOpen.current) toggle.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const set = (key: Key, value: string) =>
    setEditing((current) => current && { ...current, draft: { ...current.draft, [key]: value } });

  const close = () => {
    setProblem(null);
    setEditing(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing || busy) return;
    save({ companyMeta: editing.draft }, { companyMeta: editing.seen }, () => setEditing(null));
  };

  return (
    <JobPanel
      name="company"
      title="Company and role"
      defaultOpen={known}
      actions={(openPanel) => !editing && (
        <button
          ref={toggle}
          type="button"
          className={`btn quiet ${styles.tool}`}
          onClick={() => {
            openPanel();
            setEditing({ draft: meta, seen: meta });
          }}
        >
          {known ? 'Edit company info' : 'Add company info'}
        </button>
      )}
    >
      {editing ? (
        <form className={styles.form} onSubmit={submit}>
          {FACTS.map(([key, label], index) => (
            <label key={key} className="field">
              <span>{label}</span>
              <input
                ref={index === 0 ? first : undefined}
                type={key === 'website' ? 'url' : 'text'}
                value={editing.draft[key] ?? ''}
                maxLength={DETAIL_LIMITS.companyMeta[key]}
                placeholder={key === 'website' ? 'https://' : undefined}
                disabled={busy}
                onChange={(event) => set(key, event.target.value)}
              />
            </label>
          ))}
          <label className={`field ${styles.wide}`}>
            <span>About the company</span>
            <textarea
              rows={4}
              value={editing.draft.description ?? ''}
              maxLength={DETAIL_LIMITS.companyMeta.description}
              disabled={busy}
              onChange={(event) => set('description', event.target.value)}
            />
          </label>
          <div className={`${styles.actions} ${styles.wide}`}>
            {problem && <p role="alert" className="problem">{problem}</p>}
            <button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save company info'}</button>
          </div>
        </form>
      ) : known ? (
        <>
          {meta.description && <p className={styles.about}>{meta.description}</p>}
          {FACTS.some(([key]) => meta[key]) && (
            <dl className={styles.facts}>
              {FACTS.map(([key, label]) => meta[key] && (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    {key === 'website'
                      ? <a href={meta.website} target="_blank" rel="noopener noreferrer">{new URL(meta.website!).hostname.replace(/^www\./, '')}</a>
                      : meta[key]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </>
      ) : (
        <p className={styles.empty}>
          Nothing about this company yet. izipply reads it when you record a job <ExtensionLink>in the extension</ExtensionLink>, or you can add it here.
        </p>
      )}
    </JobPanel>
  );
}
