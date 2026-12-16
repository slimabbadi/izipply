import type { Metadata } from 'next';
import { Calendar } from '@/components/calendar';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { calendarItems, listCalendarJobs } from '@/lib/calendar';
import { resolveCalendarParams } from '@/lib/calendar-view';
import { dayOf } from '@/lib/dates';
import { db } from '@/lib/db';

export const metadata: Metadata = { title: 'Calendar' };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const now = new Date();
  const today = dayOf(now);
  const params = resolveCalendarParams(await searchParams, today);
  const [items, jobs] = await Promise.all([
    calendarItems(db, { from: params.from, to: params.to }, now),
    listCalendarJobs(db),
  ]);
  return (
    <>
      <Calendar
        today={today}
        view={params.view}
        date={params.date}
        filters={params.filters}
        items={items}
        jobs={jobs}
      />
      <PageHydration />
    </>
  );
}
