import { browser } from 'wxt/browser';
import { launch } from './tasks';

/**
 * Whether the owner agreed to what the welcome page says izipply reads and saves. Only `true` lets izipply work:
 * `false` is a new install still waiting for the answer, and a missing value counts as no. The key is outside the
 * store's `Shape`, so backups and sync never carry it and restoring a backup can't agree for anyone.
 */
const CONSENT_KEY = 'consent';

const read = async () => (await browser.storage.local.get(CONSENT_KEY))[CONSENT_KEY] as boolean | undefined;

export const hasConsent = async (): Promise<boolean> => (await read()) === true;

/** Only the welcome page's two choices call this. */
export const giveConsent = (): Promise<void> => browser.storage.local.set({ [CONSENT_KEY]: true });

/** Any of these is there once an install from before izipply asked has been used. */
const USED_KEYS = ['profile', 'applications', 'answers', 'settings', 'syncState'];

/**
 * Runs on install, update and browser start, and when izipply's own pages open. An install from before izipply asked has no value yet and
 * keeps working. A new one is marked as asked, so a later update can't mistake it for an old one and agree for the
 * owner. Chrome doesn't report every replaced folder as an update, so data stored without an answer also tells an old
 * install apart: a new one can't store any before the answer.
 */
export async function settleConsent(event: string): Promise<void> {
  if ((await read()) !== undefined) return;
  const earlier = event === 'update'
    || Object.values(await browser.storage.local.get(USED_KEYS)).some((value) => value !== undefined);
  if (earlier || event === 'install') await browser.storage.local.set({ [CONSENT_KEY]: earlier });
}

/** Reports the answer now and whenever it changes. */
export function watchConsent(onValue: (agreed: boolean) => void): () => void {
  const report = () => launch('reading the consent', async () => onValue(await hasConsent()));
  browser.storage.onChanged.addListener(report);
  report();
  return () => browser.storage.onChanged.removeListener(report);
}

/** Content scripts start through this: at once when the owner agreed, or as soon as they do, without a reload. */
export function whenAgreed(start: () => void): void {
  let waiting = true;
  const stop = watchConsent((agreed) => {
    if (!agreed || !waiting) return;
    waiting = false;
    stop();
    start();
  });
}
