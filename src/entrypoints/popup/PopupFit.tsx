import { useMemo, useState } from 'react';
import { scoreAtsFit } from '@/lib/ats-fit';
import { RESUME_FIT } from '@/lib/vocab';
import { Icon } from '@/ui/icons';

/** The popup's resume fit. Kept in its own chunk so the popup shell stays small until a job has fit inputs. */
export function PopupFit({ resumeText, title, postingText, requirements, tasks }: {
  resumeText: string;
  title?: string;
  postingText?: string;
  requirements?: string[];
  tasks?: string[];
}) {
  const [open, setOpen] = useState(false);
  const fit = useMemo(
    () => scoreAtsFit({ resumeText, title, postingText, requirements, tasks }),
    [resumeText, title, postingText, requirements, tasks],
  );
  const missing = fit.missingKeywords.slice(0, 8);
  return (
    <li>
      <button type="button" className="popup-fit" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="popup-ready-label">{RESUME_FIT}</span>
        <span className="popup-score">{fit.score}</span>
        <span className="popup-ready-value">
          {fit.matchedKeywords.length} matched, {fit.missingKeywords.length} missing
        </span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div className="popup-keywords">
          {missing.length ? (
            <>
              <p>Not in your resume text:</p>
              <ul aria-label="Missing keywords">
                {missing.map((word) => <li key={word}>{word}</li>)}
              </ul>
            </>
          ) : (
            <p>Your resume text covers every keyword found.</p>
          )}
        </div>
      )}
    </li>
  );
}
