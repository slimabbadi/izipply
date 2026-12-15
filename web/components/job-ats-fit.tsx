'use client';

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { scoreAtsFit, type AtsFitResult, type AtsRequirementMatch } from '@shared/ats-fit';
import { extractResumeText } from '@shared/resume-text';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { launch } from '@shared/tasks';
import { RESUME_FIT } from '@shared/vocab';
import { JobPanel } from '@/components/job-panel';
import styles from './job-detail.module.css';

/** One resume for every job, in this browser only. */
const RESUME_KEY = 'jobfill:resume-text';
const RESUME_LIMIT = 100_000;

const BAND: Record<AtsFitResult['band'], string> = { strong: 'Strong fit', good: 'Good fit', partial: 'Partial fit', low: 'Low fit' };

/**
 * How well the owner's resume covers this posting, worked out in the browser. The resume text is
 * never part of a request: this component calls no server action and submits no form.
 */
export function JobAtsFit({ title, requirements, tasks, posting }: {
  title: string;
  requirements: string[];
  tasks: string[];
  posting: string;
}) {
  /** Null until this browser's storage has been read; the server never has it. */
  const [resume, setResume] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(true);
  const [reading, setReading] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const latest = useRef('');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    latest.current = readStorage('local', RESUME_KEY) ?? '';
    setResume(latest.current);
  }, []);

  // A file that couldn't be read leaves pasting, so the field for it opens and takes focus.
  useEffect(() => {
    if (warning) textarea.current?.focus();
  }, [warning]);

  const keep = (text: string) => {
    const next = text.slice(0, RESUME_LIMIT);
    latest.current = next;
    setResume(next);
    setKept(writeStorage('local', RESUME_KEY, next));
  };

  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared, so choosing the same file again is still a change.
    event.target.value = '';
    if (!file) return;
    setReading(true);
    setWarning(null);
    launch('reading the resume file', async () => {
      const read = await extractResumeText(file);
      setReading(false);
      setOpen(true);
      setWarning(read.warning ?? null);
      if (!read.text) return;
      const current = latest.current;
      if (current.trim() && current !== read.text && !confirm('Replace your resume text with the text from this file?')) return;
      keep(read.text);
    });
  };

  const scoredResume = useDeferredValue(resume ?? '');
  const result = useMemo(() => {
    // A title alone says too little to score, so without a posting there is nothing to match.
    const hasPosting = requirements.length > 0 || tasks.length > 0 || posting.trim() !== '';
    return scoreAtsFit({
      resumeText: scoredResume,
      title: hasPosting ? title : '',
      postingText: posting,
      requirements,
      tasks,
    });
  }, [scoredResume, title, posting, requirements, tasks]);
  const scored = scoredResume.trim() !== '' && result.matchedKeywords.length + result.missingKeywords.length > 0;

  return (
    <JobPanel
      name="fit"
      title={RESUME_FIT}
      titleId={`${id}-title`}
      defaultOpen={false}
      actions={(openPanel) => resume !== null && (
        <button
          type="button"
          className={`btn quiet ${styles.tool}`}
          aria-expanded={open}
          aria-controls={`${id}-drawer`}
          onClick={() => {
            openPanel();
            setOpen(!open);
          }}
        >
          {open ? 'Close resume text' : resume.trim() ? 'Edit resume text' : 'Add resume text'}
        </button>
      )}
    >
      {resume !== null && (
        <>
          {scored ? (
            <div>
              <p className={styles.score}><strong>{result.score}%</strong><span>{BAND[result.band]}</span></p>
              <div className={styles.bar} role="meter" aria-label={`${RESUME_FIT} score`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={result.score}>
                <span style={{ width: `${result.score}%` }} />
              </div>
            </div>
          ) : (
            // Says what is missing before there can be a score.
            <p className={styles.summary}>{result.summary}</p>
          )}
        </>
      )}

      {open && (
        <div className={styles.drawer} id={`${id}-drawer`}>
          <label className="field">
            <span>Resume text</span>
            <textarea
              ref={textarea}
              rows={9}
              value={resume ?? ''}
              maxLength={RESUME_LIMIT}
              placeholder="Paste your resume here"
              onChange={(event) => keep(event.target.value)}
            />
          </label>
          {warning && <p role="alert" className="problem">{warning}</p>}
          {!kept && <p role="alert" className="problem">This browser is blocking storage, so the text lasts only until you leave this page.</p>}
          <div className={styles.actions}>
            <label className="btn file">
              {reading ? 'Reading file…' : 'Upload .txt, .docx or .pdf'}
              <input type="file" accept=".txt,.docx,.pdf" disabled={reading} onChange={upload} />
            </label>
            {resume?.trim() && (
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  if (!confirm('Remove your resume text from this browser?')) return;
                  setWarning(null);
                  keep('');
                }}
              >
                Remove resume text
              </button>
            )}
          </div>
        </div>
      )}

      <p className={styles.privacy}>Stored only in this browser, never sent to the server.</p>

      {scored && (
        <>
          <Keywords title="Matched keywords" words={result.matchedKeywords} none="None of the posting’s keywords are in your resume yet." />
          <Keywords title="Missing keywords" words={result.missingKeywords} none="Nothing is missing." missing />
          <Coverage title="Requirement coverage" lines={result.requirementMatches} />
          <Coverage title="Task coverage" lines={result.taskMatches} />
        </>
      )}
    </JobPanel>
  );
}

function Keywords({ title, words, none, missing }: { title: string; words: string[]; none: string; missing?: boolean }) {
  return (
    <div className={styles.keywords} data-missing={missing || undefined}>
      <h3 className={styles.subtitle}>{title} <span className="count">{words.length}</span></h3>
      {words.length > 0
        ? <ul>{words.map((word) => <li key={word}>{word}</li>)}</ul>
        : <p className="hint">{none}</p>}
    </div>
  );
}

/** Each line carries its own text: the score leaves out lines with nothing to match, so positions don't line up. */
function Coverage({ title, lines }: { title: string; lines: AtsRequirementMatch[] }) {
  if (!lines.length) return null;
  return (
    <div className={styles.coverage}>
      <h3 className={styles.subtitle}>
        {title} <span className="count">{lines.filter((line) => line.matched).length}/{lines.length}</span>
      </h3>
      <ul>
        {lines.map((line, index) => (
          <li key={`${index}-${line.text}`} data-matched={line.matched || undefined}>
            <p>{line.text}</p>
            <span className={styles.verdict}>{line.matched ? 'Covered' : 'Not covered'}</span>
            {line.missingTerms.length > 0 && <p className={styles.terms}>Not in your resume: {line.missingTerms.join(', ')}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
