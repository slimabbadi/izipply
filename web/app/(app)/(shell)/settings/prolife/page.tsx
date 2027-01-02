import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { PageHydration } from '@/components/hydration-mark';
import { ProlifeImport, type ProlifeRow } from '@/components/prolife-import';
import { SectionCard } from '@/components/section-card';
import { Button } from '@/components/ui/button';
import { requireOwner } from '@/lib/auth';
import { shortDate } from '@/lib/dates';
import { db } from '@/lib/db';
import { prolifeConfig } from '@/lib/prolife/config';
import { standings } from '@/lib/prolife/decide';
import { prolifeReader, ProlifeProblem, type Batch, type BatchSummary } from '@/lib/prolife/github';

export const metadata: Metadata = { title: 'ProLife' };

const PAGE = '/settings/prolife';

type View = { batch: Batch; rows: ProlifeRow[] } | { batches: BatchSummary[] } | { problem: string };

async function load(batch: number | null): Promise<View> {
  const config = prolifeConfig();
  if (!config) notFound();
  const reader = prolifeReader(config);
  try {
    if (batch === null) return { batches: await reader.batches() };
    const found = await reader.batch(batch);
    const held = await standings(db, found.records.flatMap(({ source, evidence }) => (evidence ? [{ source, evidence }] : [])));
    return {
      batch: found,
      rows: found.records.map(({ source, issue, title, preparation, recruitment, evidence, problem }) => ({
        issue, title, preparation, recruitment, problem,
        details: evidence && {
          digest: evidence.digest,
          company: evidence.manifest.company,
          role: evidence.manifest.role,
          url: evidence.manifest.sourceUrl,
          location: evidence.manifest.location,
          sent: evidence.submission && shortDate(evidence.submission.submittedAt),
          standing: held.get(source)!,
        },
      })),
    };
  } catch (error) {
    if (error instanceof ProlifeProblem) return { problem: error.shown };
    throw error;
  }
}

export default async function ProlifePage({ searchParams }: { searchParams: Promise<{ batch?: string | string[] }> }) {
  await requireOwner();
  const { batch: raw } = await searchParams;
  if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw))) notFound();
  const view = await load(raw === undefined ? null : Number(raw));
  return (
    <>
      <div className="topbar narrow">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/settings?tab=connection">Settings</Link>
          <ChevronRight className="icon" size={16} aria-hidden />
          {raw === undefined ? <h1 className="crumb" aria-current="page">ProLife</h1> : (
            <>
              <Link href={PAGE} prefetch={false}>ProLife</Link>
              <ChevronRight className="icon" size={16} aria-hidden />
              <h1 className="crumb" aria-current="page">{'batch' in view ? view.batch.key : 'Batch'}</h1>
            </>
          )}
        </nav>
      </div>
      <div className="content narrow">
        {'problem' in view ? (
          <section className="empty">
            <p role="alert">{view.problem}</p>
            <p className="hint">Nothing on your board was changed.</p>
            <Button asChild><Link href={raw === undefined ? PAGE : `${PAGE}?batch=${raw}`} prefetch={false}>Try again</Link></Button>
          </section>
        ) : 'batch' in view ? (
          <ProlifeImport batch={view.batch.number} rows={view.rows} />
        ) : view.batches.length === 0 ? (
          <section className="empty">
            <p>No finished batches yet. A batch shows here once ProLife marks it ready.</p>
            <p className="hint">Application history from before batches isn’t listed, because it doesn’t record exactly what was sent.</p>
          </section>
        ) : (
          <SectionCard
            titleId="prolife-h"
            title="Batches"
            description="Open a batch to compare it with your board. Nothing is added until you choose it."
            contentClassName="gap-0 p-0"
          >
            {view.batches.map((batch) => (
              <div key={batch.number} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 last:border-b-0">
                <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                  <h3 className="text-label font-semibold">{batch.key}</h3>
                  <p className="text-caption text-text-2">
                    {batch.count} {batch.count === 1 ? 'application' : 'applications'}, {batch.open ? 'in progress' : 'finished'}
                  </p>
                </div>
                <Button asChild>
                  <Link href={`${PAGE}?batch=${batch.number}`} prefetch={false} aria-label={`Review ${batch.key}`}>Review</Link>
                </Button>
              </div>
            ))}
          </SectionCard>
        )}
      </div>
      <PageHydration />
    </>
  );
}
