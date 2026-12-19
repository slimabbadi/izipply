import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Trash } from '@/components/trash';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { shortDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { listTrash } from '@/lib/purge-jobs';
import { TRASH_DAYS } from '@/lib/trash';

export const metadata: Metadata = { title: 'Trash' };

export default async function TrashPage() {
  await requireOwner();
  const rows = await listTrash(db);
  return (
    <>
      <div className="topbar narrow">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/settings">Settings</Link>
          <ChevronRight className="icon" size={16} aria-hidden />
          <h1 className="crumb" aria-current="page">Trash <span className="count">{rows.length}</span></h1>
        </nav>
      </div>
      <div className="content narrow">
        <Trash
          description={`Deleted jobs stay here for ${TRASH_DAYS} days, off the board, Home and Analytics. After that the job and its emails are erased for good.`}
          rows={rows.map((row) => ({
            id: row.id,
            company: row.company,
            title: row.title,
            status: row.status,
            when: row.deletedAt ? shortDate(row.deletedAt) : '',
            daysLeft: row.daysLeft,
          }))}
        />
      </div>
      <PageHydration />
    </>
  );
}
