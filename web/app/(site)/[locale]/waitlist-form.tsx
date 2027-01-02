'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { WaitlistLocale, WaitlistState } from '@/lib/waitlist';
import { keepDraft } from '@/lib/keep-draft';
import { joinWaitlistAction } from './actions';
import type { Copy } from './copy';

const idle: WaitlistState = { status: 'idle' };

export function WaitlistForm({ locale, copy }: { locale: WaitlistLocale; copy: Copy['form'] }) {
  const [state, action, pending] = useActionState(
    (previous: WaitlistState, form: FormData) => keepDraft<WaitlistState>(joinWaitlistAction(previous, form), {
      status: 'error', code: 'failed', email: String(form.get('email') ?? ''), consent: form.get('consent') !== null,
    }),
    idle,
  );
  const email = useRef<HTMLInputElement>(null);
  const consent = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLDivElement>(null);

  // Move focus to what needs attention, so keyboard and screen reader users land on it.
  useEffect(() => {
    if (state.status === 'done') done.current?.focus();
    else if (state.status === 'error' && state.code === 'email') email.current?.focus();
    else if (state.status === 'error' && state.code === 'consent') consent.current?.focus();
  }, [state]);

  const error = state.status === 'error' ? state.code : null;

  return (
    <div className="wl-panel" id="waitlist">
      {/* Always in the page, so the announcement of what lands in it is not missed. */}
      <div ref={done} className="wl-done" role="status" aria-live="polite" tabIndex={-1}>
        {state.status === 'done' && (
          <>
            <h3>{copy.doneTitle}</h3>
            <p>{copy.done}</p>
          </>
        )}
      </div>
      {state.status !== 'done' && (
        <form action={action} noValidate aria-labelledby="waitlist-heading">
          <h3 id="waitlist-heading">{copy.heading}</h3>
          <input type="hidden" name="locale" value={locale} />
          <div className="wl-trap" aria-hidden="true">
            <label>
              {copy.honeypot}
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>

          <div className="wl-field">
            <label htmlFor="waitlist-email">{copy.email}</label>
            <input
              ref={email}
              id="waitlist-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              spellCheck={false}
              placeholder={copy.placeholder}
              defaultValue={state.status === 'error' ? state.email : ''}
              required
              aria-invalid={error === 'email' || undefined}
              aria-describedby={error === 'email' ? 'waitlist-email-error' : undefined}
            />
            {error === 'email' && <p className="wl-error" id="waitlist-email-error" role="alert">{copy.errors.email}</p>}
          </div>

          <div className="wl-field">
            <label className="wl-check" htmlFor="waitlist-consent">
              <input
                ref={consent}
                id="waitlist-consent"
                name="consent"
                type="checkbox"
                defaultChecked={state.status === 'error' && state.consent}
                required
                aria-invalid={error === 'consent' || undefined}
                aria-describedby={error === 'consent' ? 'waitlist-consent-error waitlist-notice' : 'waitlist-notice'}
              />
              <span>{copy.consent}</span>
            </label>
            {error === 'consent' && <p className="wl-error" id="waitlist-consent-error" role="alert">{copy.errors.consent}</p>}
          </div>

          <div className="wl-notice" id="waitlist-notice">
            <strong>{copy.noticeTitle}</strong>
            <p>{copy.notice}</p>
          </div>

          {(error === 'rate' || error === 'failed') && <p className="wl-error" role="alert">{copy.errors[error]}</p>}
          <button className="btn primary wl-submit" disabled={pending}>{pending ? copy.pending : copy.submit}</button>
          <p className="wl-confirm">{copy.confirmation}</p>
        </form>
      )}
    </div>
  );
}
