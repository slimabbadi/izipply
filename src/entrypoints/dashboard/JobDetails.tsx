/** The drawer's posting details: the company card, the requirement and task lists, and the resume fit. */
import { useRef, useState } from 'react';
import { scoreAtsFit } from '@/lib/ats-fit';
import type { AtsRequirementMatch } from '@/lib/ats-fit';
import { DETAIL_LIMITS } from '@/lib/job-details';
import type { CompanyMeta } from '@/lib/types';

const META_FIELDS: [key: keyof CompanyMeta, label: string][] = [
  ['website', 'Website'],
  ['industry', 'Industry'],
  ['size', 'Size'],
  ['workMode', 'Work mode'],
  ['employmentType', 'Employment type'],
  ['salary', 'Salary'],
];

export function CompanyCard({ meta, onChange }: { meta: CompanyMeta; onChange: (key: keyof CompanyMeta, value: string) => void }) {
  return (
    <div className="company-card">
      <h3>Company details</h3>
      <div className="company-grid">
        {META_FIELDS.map(([key, label]) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <input type={key === 'website' ? 'url' : 'text'} value={meta[key] ?? ''} maxLength={DETAIL_LIMITS.companyMeta[key]}
              pattern={key === 'website' ? 'https?://.*' : undefined} onChange={(e) => onChange(key, e.target.value)} />
          </label>
        ))}
      </div>
      <label className="field">
        <span>About the employer</span>
        <textarea rows={3} value={meta.description ?? ''} maxLength={DETAIL_LIMITS.companyMeta.description}
          onChange={(e) => onChange('description', e.target.value)} />
      </label>
    </div>
  );
}

export function ItemList({ title, noun, items, onChange }: {
  title: string;
  /** One item, lowercase: "requirement" */
  noun: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const [added, setAdded] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  return (
    <section className="items">
      <h3>
        {title} <span className="count">{items.length}</span>
      </h3>
      {items.length > 0 && (
        <ul>
          {items.map((item, i) => (
            <li key={i}>
              <textarea rows={1} value={item} maxLength={DETAIL_LIMITS.item} aria-label={`${title.slice(0, -1)} ${i + 1}`}
                autoFocus={added && i === items.length - 1}
                onChange={(e) => onChange(items.map((old, at) => (at === i ? e.target.value.replace(/\n/g, ' ') : old)))} />
              <button type="button" className="btn quiet" aria-label={`Remove ${noun} ${i + 1}`}
                onClick={() => {
                  setAdded(false);
                  onChange(items.filter((_, at) => at !== i));
                  // The removed button had focus; keep it inside the drawer.
                  add.current?.focus();
                }}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <button ref={add} type="button" className="btn quiet" disabled={items.length >= DETAIL_LIMITS.items}
        onClick={() => {
          setAdded(true);
          onChange([...items, '']);
        }}>
        Add {noun}
      </button>
    </section>
  );
}

function Matches({ title, matches }: { title: string; matches: AtsRequirementMatch[] }) {
  if (!matches.length) return null;
  return (
    <section>
      <h3>{title}</h3>
      <ul className="matches">
        {matches.map((match, i) => (
          <li key={i}>
            <p>{match.text}</p>
            <p className="match-state">
              <span className={`dot ${match.matched ? 'match' : ''}`} aria-hidden="true" />
              {match.matched ? 'Covered' : 'Not covered'}
              {match.missingTerms.length > 0 && <span>Missing: {match.missingTerms.join(', ')}</span>}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Keywords({ title, words }: { title: string; words: string[] }) {
  if (!words.length) return null;
  return (
    <section>
      <h3>{title} <span className="count">{words.length}</span></h3>
      <ul className="keywords">
        {words.map((word) => <li key={word}>{word}</li>)}
      </ul>
    </section>
  );
}

const BAND = { strong: 'Strong fit', good: 'Good fit', partial: 'Partial fit', low: 'Low fit' } as const;

export function AtsFitView({ resumeText, title, postingText, requirements, tasks, onAddRequirements }: {
  resumeText: string;
  title: string;
  postingText: string;
  requirements: string[];
  tasks: string[];
  onAddRequirements: () => void;
}) {
  if (!resumeText.trim()) {
    return (
      <div className="empty">
        <p>Add your resume text to score this job against it. The text stays in this browser.</p>
        {/* A new tab keeps what is typed in this drawer; the score updates once the text is saved. */}
        <a className="btn" href="#profile" target="_blank">Add resume text in Profile</a>
      </div>
    );
  }
  if (!requirements.some((item) => item.trim()) && !tasks.some((item) => item.trim()) && !postingText.trim()) {
    return (
      <div className="empty">
        <p>This job has no requirements, tasks or posting text to score yet.</p>
        <button type="button" className="btn" onClick={onAddRequirements}>Add requirements</button>
      </div>
    );
  }
  const fit = scoreAtsFit({ resumeText, title, postingText, requirements, tasks });
  return (
    <>
      <div className="fit-summary">
        <p className="fit-score">
          <strong>{fit.score}</strong>
          <span>out of 100</span>
          <em>{BAND[fit.band]}</em>
        </p>
        <p className="muted small">{fit.summary}</p>
        <p className="hint">A keyword match made in this browser. It can’t judge experience worded differently.</p>
      </div>
      <Keywords title="Missing keywords" words={fit.missingKeywords} />
      <Keywords title="Matched keywords" words={fit.matchedKeywords} />
      <Matches title="Requirements" matches={fit.requirementMatches} />
      <Matches title="Tasks" matches={fit.taskMatches} />
    </>
  );
}
