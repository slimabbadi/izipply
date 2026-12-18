import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EffortsReport } from '@/components/efforts-report';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { dayOf, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import { effortRows } from '@/lib/efforts';
import { effortRangeLabel, formatEffortRows, resolveEffortParams } from '@/lib/efforts-report';

export const metadata: Metadata = { title: 'Proof of efforts' };

export default async function EffortsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const now = new Date();
  const today = dayOf(now);
  const params = resolveEffortParams(await searchParams, today);
  const sourceRows = await effortRows(db, params);
  const rows = formatEffortRows(sourceRows, params.lang);
  const zone = timeZone.replace(/_/g, ' ');
  const count = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`;

  return (
    <>
      <div className="topbar page-head">
        <div>
          <h1 className="crumb">Proof of efforts</h1>
          <p className="page-meta">
            {effortRangeLabel(params, 'en')} · {count} · dates in {zone}.
          </p>
        </div>
        <div className="topbar-actions">
          <Button asChild><Link href="/analytics">Back to Analytics</Link></Button>
        </div>
      </div>

      <EffortsReport params={params} today={today} rows={rows} />
      <PageHydration />
    </>
  );
}
