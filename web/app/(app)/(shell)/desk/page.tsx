import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHydration } from '@/components/hydration-mark';
import { ScoutFrame } from '@/components/scout-frame';
import { requireOwner } from '@/lib/auth';
import { scoutOrigin } from '@/lib/scout';

export const metadata: Metadata = { title: 'Scout' };

export default async function ScoutPage() {
  await requireOwner();
  const origin = scoutOrigin();
  if (!origin) notFound();
  return (
    <>
      <ScoutFrame origin={origin} />
      <PageHydration />
    </>
  );
}
