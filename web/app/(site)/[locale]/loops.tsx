import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';

/**
 * Two small looping product moments beside the reply loop: autofill filling a field and its source
 * chip, and a job card moving from Applied to Interviewing. Both are CSS animations on fixed-size
 * frames; reduced motion shows the finished picture.
 */
export function AutofillLoop({ locale }: { locale: WaitlistLocale }) {
  const c = COPY[locale].loops.autofill;
  return (
    <figure className="lp-shot lp-mini lp-mini--autofill" data-loop="autofill">
      <div className="iz-app lp-shot-frame lp-mini-frame" aria-hidden="true">
        <div className="lp-form lp-mini-form">
          <div className="lp-form-page">
            <div className="lp-field" data-state="filled">
              <span className="lp-field-label">{c.label}</span>
              <span className="lp-input lp-mini-input">
                <span className="lp-mini-value">{c.value}</span>
                <span className="lp-mini-caret" />
                <span className="lp-mini-source">{c.source}</span>
              </span>
            </div>
          </div>
        </div>
      </div>
      <figcaption>
        <span className="lp-sr">{c.figure} </span>
        {COPY[locale].exampleData}
      </figcaption>
    </figure>
  );
}

export function BoardMoveLoop({ locale }: { locale: WaitlistLocale }) {
  const c = COPY[locale].loops.board;
  return (
    <figure className="lp-shot lp-mini lp-mini--board" data-loop="board">
      <div className="iz-app lp-shot-frame lp-mini-frame" aria-hidden="true">
        <div className="lp-mini-board">
          <div className="lp-column">
            <p className="lp-column-head">
              <span className="iz-dot" data-s="applied" />
              {c.applied}
              <span className="lp-mini-counts">
                <span className="iz-count lp-mini-from-count">2</span>
                <span className="iz-count lp-mini-to-count">1</span>
              </span>
            </p>
            <div className="lp-mini-slot" />
          </div>
          <div className="lp-column">
            <p className="lp-column-head">
              <span className="iz-dot" data-s="interviewing" />
              {c.interviewing}
              <span className="lp-mini-counts">
                <span className="iz-count lp-mini-from-count">1</span>
                <span className="iz-count lp-mini-to-count">2</span>
              </span>
            </p>
            <div className="lp-mini-slot" />
          </div>
          <div className="lp-job lp-mini-card">
            <b>{c.role}</b>
            <span>{c.company}</span>
          </div>
        </div>
      </div>
      <figcaption>
        <span className="lp-sr">{c.figure} </span>
        {COPY[locale].exampleData}
      </figcaption>
    </figure>
  );
}
