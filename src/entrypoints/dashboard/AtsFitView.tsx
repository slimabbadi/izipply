/** The drawer's resume fit: keyword matching against the job's requirements, tasks and posting text. */
import { scoreAtsFit } from '@/lib/ats-fit';
import type { AtsRequirementMatch } from '@/lib/ats-fit';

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
