'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { GMAIL_PATH } from '@shared/vocab';
import type { GmailCheck } from '@/lib/sidebar';
import { useNotice } from './notice';
import { useShortcut } from './shortcut';

/** How long a check may take before the button stops waiting for it. */
export const CHECK_WAIT_MS = 30_000;

/**
 * Asks the worker to read Gmail now, from any page. The worker tells open pages when it has finished and the
 * layout is drawn again with the new time, so the button waits for that time to change and never guesses.
 */
export function CheckEmail({ mail, demo, check }: { mail: GmailCheck | null; demo: boolean; check: () => Promise<void> }) {
  const router = useRouter();
  const notice = useNotice();
  /** The last finished check when this one was asked for. */
  const [asked, setAsked] = useState<{ after: number | null } | null>(null);
  const ranAt = mail?.ranAt ?? null;
  const problem = mail?.problem ?? '';
  const checking = asked !== null;

  useEffect(() => {
    if (!asked || ranAt === asked.after) return;
    setAsked(null);
    if (problem) notice(problem, undefined, { failed: true });
    else notice('Email checked.');
  }, [asked, ranAt, problem, notice]);

  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => {
      setAsked(null);
      notice('The check hasn’t finished yet. New replies show on Home when it has.');
      // The message that it ended may have been missed, so look once.
      router.refresh();
    }, CHECK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [asked, notice, router]);

  const press = useCallback(() => {
    if (checking) return;
    if (demo) return notice('Email isn’t read in the demo. The replies here are examples.');
    if (!mail || mail.reconnect) return router.push(GMAIL_PATH);
    if (mail.paused && mail.paused.until > Date.now()) return notice(`Gmail asked izipply to wait. The next check can run at ${mail.paused.at}.`);
    setAsked({ after: mail.ranAt });
    check().catch((error: unknown) => {
      console.error('izipply: asking for an email check failed:', error);
      setAsked(null);
      notice('Couldn’t ask for a check. Try again.', undefined, { failed: true });
    });
  }, [check, checking, demo, mail, notice, router]);
  useShortcut('alt+m', press);

  if (!demo && (!mail || mail.reconnect)) {
    const label = mail ? 'Reconnect email' : 'Connect email';
    return (
      // On every page and rarely pressed, so it doesn't load Settings ahead of time.
      <Link href={GMAIL_PATH} prefetch={false} className="sidebar-tool" data-attention={mail ? true : undefined} title={label} aria-keyshortcuts="Alt+M">
        <Mail className="icon" size={16} aria-hidden />
        <span>{label}</span>
      </Link>
    );
  }
  const state = demo ? 'Off' : problem ? 'Failed' : mail?.ran;
  return (
    <button
      type="button"
      className="sidebar-tool"
      data-busy={checking || undefined}
      data-attention={(!demo && problem !== '') || undefined}
      aria-disabled={checking || undefined}
      aria-keyshortcuts="Alt+M"
      title={`Check email (Alt+M)${!demo && mail?.ran ? `. Last check: ${mail.ran}` : ''}`}
      onClick={press}
    >
      <Mail className="icon" size={16} aria-hidden />
      <span>{checking ? 'Checking email' : 'Check email'}</span>
      {!checking && state && <span className="sidebar-tool-state">{state}</span>}
    </button>
  );
}
