import { browser } from 'wxt/browser';
import type { Application } from './types';

/** The stored job list, kept out of the main store so the LinkedIn highlighter doesn't load profile and history code. */
export async function getApplications(): Promise<Application[]> {
  const result = await browser.storage.local.get('applications');
  return (result.applications as Application[] | undefined) ?? [];
}
