import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReviewDesk } from '@/components/desk/review-desk';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { deskConfig } from '@/lib/prolife/desk-config';

export const metadata: Metadata = { title: 'Scout review desk' };

/** The applications come from the owner's computer after the page has loaded, so none of them is in its HTML. */
export default async function DeskPage() {
  await requireOwner();
  if (!deskConfig()) notFound();
  return (
    <>
      <ReviewDesk />
      <PageHydration />
    </>
  );
}
