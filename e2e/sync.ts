import { expect } from '@playwright/test';
import { calendarDay } from '../src/lib/calendar-day';

export const server = () => process.env.E2E_SERVER!;
export const headers = () => ({ authorization: `Bearer ${process.env.E2E_TOKEN!}`, 'content-type': 'application/json' });

export async function push(mutation: unknown) {
  const response = await fetch(`${server()}/api/sync`, { method: 'POST', headers: headers(), body: JSON.stringify(mutation) });
  expect(response.ok).toBe(true);
}

/** Soft-deletes seeded jobs on the shared E2E server so tests do not leak open jobs into later specs. */
export async function forget(ids: string[], offsetMs = 120_000) {
  const updatedAt = Date.now() + offsetMs;
  await Promise.all(ids.map((id) => push({ kind: 'delete', id, updatedAt })));
}

/** The owner's calendar day, n days from today, counted the way the app counts it. */
export function ownerDay(n: number) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(calendarDay(today).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/** Puts one applied job on the server, as a device would. */
export async function seedJob(id: string, company: string, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  await push({
    kind: 'upsert',
    job: {
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', status: 'applied', notes: '',
      appliedAt: now, createdAt: now, updatedAt: now, history: [{ status: 'applied', at: now }],
      ...overrides,
    },
  });
  return id;
}
