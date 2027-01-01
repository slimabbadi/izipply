import type { Metadata } from 'next';
import { NAV_DESK_V2 } from '@shared/vocab';
import { notFound } from 'next/navigation';
import { PageHydration } from '@/components/hydration-mark';
import { ScoutFrame } from '@/components/scout-frame';
import { requireOwner } from '@/lib/auth';
import { scoutOrigin } from '@/lib/scout';

export const metadata: Metadata = { title: NAV_DESK_V2 };

export default async function ScoutV2Page() {
  await requireOwner();
  const origin = scoutOrigin();
  if (!origin) notFound();
  return (
    <>
      <ScoutFrame origin={origin} view="flow" />
      <PageHydration />
    </>
  );
}
