'use client';

import { launch } from '@shared/tasks';
import { useState, useTransition } from 'react';
import { createCalendarFeedAction, turnOffCalendarFeedAction } from '@/lib/actions';
import { Button, SETTING_ACTION } from '@/components/ui/button';

export interface CalendarFeedMeta {
  /** Already worded by the server, like the device token dates. */
  createdAt: string;
  lastFetchedAt: string | null;
}

/**
 * Settings → Calendar subscription. A new link is shown in full only in the moment it is made;
 * after that the page keeps just when it was created and when a calendar last fetched it.
 */
export function CalendarSubscription({ initial }: { initial: CalendarFeedMeta | null }) {
  const [meta, setMeta] = useState(initial);
  const [link, setLink] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [copy, setCopy] = useState<'copied' | 'failed' | null>(null);

  const create = (replacing: boolean) => {
    if (replacing && !confirm('Replace the calendar link? The old link stops working right away.')) return;
    setProblem(null);
    setCopy(null);
    start(async () => {
      try {
        const result = await createCalendarFeedAction();
        if ('message' in result) {
          setProblem(result.message);
          return;
        }
        setLink(result.url);
        setMeta({ createdAt: result.createdAt, lastFetchedAt: null });
      } catch {
        setProblem('The calendar link wasn’t created. Check your connection and try again.');
      }
    });
  };

  const turnOff = () => {
    if (!confirm('Turn off the calendar subscription? Anyone with the old link can no longer see these dates.')) return;
    setProblem(null);
    setCopy(null);
    start(async () => {
      try {
        if (await turnOffCalendarFeedAction()) {
          setLink(null);
          setMeta(null);
        } else {
          setProblem('The calendar subscription wasn’t turned off. Try again.');
        }
      } catch {
        setProblem('The calendar subscription wasn’t turned off. Check your connection and try again.');
      }
    });
  };

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <>
      <div className="setting-body">
        <h2 id="calendar-h">Calendar subscription</h2>
        <p>
          See your interviews, follow-ups, deadlines and own calendar entries in Google, Apple or Outlook calendar.
          Anyone with the link can see these dates, so keep it private. Google may take up to a day to update.
        </p>
        {meta && (
          <p className="hint">
            Created {meta.createdAt}. {meta.lastFetchedAt ? `Last fetched ${meta.lastFetchedAt}.` : 'Never fetched.'}
          </p>
        )}
        {link && (
          <label className="field">
            <span>Calendar link</span>
            <input type="text" readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
            <small>Copy this link into your calendar app. You can only see it now.</small>
          </label>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
        {copy === 'copied' && <p className="hint" role="status">Copied.</p>}
        {copy === 'failed' && <p className="problem" role="alert">Couldn’t copy the link. Select it and copy it instead.</p>}
      </div>
      <div className="setting-foot">
        {meta ? (
          <>
            {link && (
              <Button className={SETTING_ACTION} disabled={busy} onClick={() => launch('copying the calendar link', copyLink)}>
                Copy
              </Button>
            )}
            <Button className={SETTING_ACTION} disabled={busy} onClick={() => create(true)}>Replace link</Button>
            <Button variant="danger" className={SETTING_ACTION} disabled={busy} onClick={turnOff}>Turn off</Button>
          </>
        ) : (
          <Button variant="primary" className={SETTING_ACTION} disabled={busy} onClick={() => create(false)}>
            {busy ? 'Creating…' : 'Create link'}
          </Button>
        )}
      </div>
    </>
  );
}
