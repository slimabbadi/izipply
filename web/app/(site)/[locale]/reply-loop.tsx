'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';
import { PICTURE_DATA } from './picture-data';

/**
 * The page's signature animation: a reply arrives, izipply suggests a status, Accept is pressed and
 * only then does the job move. Step 4 is the finished picture: it is what the server renders, what
 * reduced motion keeps, and where each cycle pauses before starting again. Steps 0–3 exist only
 * while it plays.
 */
export const FINAL_STEP = 4;
/** When each step starts, in ms after the run begins. */
const TIMELINE = [0, 350, 1350, 2700, 3050] as const;
/** How long the finished picture rests between cycles. */
export const CYCLE_PAUSE = 2400;
const CYCLE = TIMELINE[FINAL_STEP] + CYCLE_PAUSE;

export function ReplyLoop({ locale }: { locale: WaitlistLocale }) {
  const copy = COPY[locale].loop;
  const picture = PICTURE_DATA[locale];
  const [step, setStep] = useState(FINAL_STEP);
  const [canPlay, setCanPlay] = useState(false);
  const root = useRef<HTMLElement>(null);
  const timers = useRef<number[]>([]);
  const playRef = useRef<() => void>(() => undefined);

  const stop = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  const play = useCallback(() => {
    stop();
    setStep(0);
    TIMELINE.forEach((at, index) => {
      if (index > 0) timers.current.push(window.setTimeout(() => setStep(index), at));
    });
    // Loop after a pause on the finished picture. `stop` clears the pending timer on unmount,
    // when the loop leaves the viewport, or when reduced motion turns on mid-run.
    timers.current.push(window.setTimeout(() => playRef.current(), CYCLE));
  }, [stop]);

  useEffect(() => {
    playRef.current = play;
  }, [play]);

  useEffect(() => {
    const element = root.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!element || reduce.matches || typeof IntersectionObserver === 'undefined') return stop;
    setCanPlay(true);
    // Hold the first frame until the picture is in view, then loop it while it is seen.
    setStep(0);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          play();
        } else {
          stop();
          setStep(0);
        }
      },
      { threshold: 0.6 },
    );
    observer.observe(element);
    // Turning reduced motion on mid-run skips to the end.
    const onChange = () => {
      if (!reduce.matches) return;
      observer.disconnect();
      stop();
      setCanPlay(false);
      setStep(FINAL_STEP);
    };
    reduce.addEventListener('change', onChange);
    return () => {
      observer.disconnect();
      reduce.removeEventListener('change', onChange);
      stop();
    };
  }, [play, stop]);

  const moved = step >= FINAL_STEP;
  return (
    <figure ref={root} className="lp-shot lp-loop" data-step={step}>
      <div className="iz-app lp-shot-frame lp-loop-frame" aria-hidden="true">
        <div className="iz-card lp-loop-mail">
          <p className="lp-loop-from">
            <span className="lp-reply-icon"><MailIcon /></span>
            <b>{picture.loop.from}</b>
            <span className="lp-row-when">{picture.loop.time}</span>
          </p>
          <p className="lp-loop-subject">{picture.loop.subject}</p>
          <p className="lp-loop-quote">{picture.loop.quote}</p>
          <div className="lp-loop-decide">
            <span className="lp-loop-choice">
              <span className="lp-suggest">
                {picture.today.suggested} <span className="iz-chip" data-s="interviewing">{picture.status.interviewing}</span>
              </span>
              <span className="lp-reply-actions">
                <span className={`iz-btn iz-btn--sm iz-btn--primary ${step === 3 ? 'is-pressed' : ''}`}>{picture.today.accept}</span>
                <span className="iz-btn iz-btn--sm iz-btn--quiet">{picture.today.ignore}</span>
              </span>
            </span>
            <span className="lp-loop-done">
              <CheckIcon />
              {picture.loop.accepted}
            </span>
          </div>
        </div>
        <div className="lp-loop-board">
          <div className="lp-column">
            <p className="lp-column-head">
              <span className="iz-dot" data-s="applied" />
              {picture.status.applied}
              <span className="iz-count">{picture.loop.other.length + (moved ? 0 : 1)}</span>
            </p>
            <div className="lp-loop-slot lp-loop-from-slot">
              <div className="lp-loop-clip">
                <div className="lp-job lp-job--moving">
                  <b>{picture.loop.role}</b>
                  <span>{picture.loop.company}</span>
                </div>
              </div>
            </div>
            {picture.loop.other.map((card) => (
              <div key={card.company} className="lp-job">
                <b>{card.role}</b>
                <span>{card.company}</span>
              </div>
            ))}
          </div>
          <div className="lp-column">
            <p className="lp-column-head">
              <span className="iz-dot" data-s="interviewing" />
              {picture.status.interviewing}
              <span className="iz-count">{moved ? 1 : 0}</span>
            </p>
            <div className="lp-loop-slot lp-loop-to-slot">
              <div className="lp-loop-clip">
                <div className="lp-job lp-job--moving">
                  <b>{picture.loop.role}</b>
                  <span>{picture.loop.company}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption>
        <span className="lp-sr">{copy.figure} </span>
        {COPY[locale].exampleData}
        {canPlay && (
          <button type="button" className="lp-replay" onClick={play} disabled={step !== 0 && !moved}>
            {copy.replay}
          </button>
        )}
      </figcaption>
    </figure>
  );
}

function MailIcon() {
  return (
    <svg className="iz-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4h12v8.5H2zM2 4.5l6 4.5 6-4.5" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className="iz-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
}
