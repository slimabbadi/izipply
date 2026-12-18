import type { Metadata } from 'next';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { JobForm } from '@/components/job-form';
import { PageHydration } from '@/components/hydration-mark';
import { requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { companyOptions } from '@/lib/jobs';

export const metadata: Metadata = { title: 'Add job' };

export default async function NewJob() {
  await requireOwner();
  const companies = (await companyOptions(db)).map((row) => row.company);
  return (
    <>
      <div className="topbar page-head">
        <div>
          <h1 className="crumb">Add job</h1>
          <p className="page-meta">Track an application or save a posting for later.</p>
        </div>
      </div>
      <div className="content">
        <Card asChild className="overflow-visible">
          <section aria-labelledby="new-job-h">
            <CardHeader className="border-b border-border">
              <h2 id="new-job-h" className="text-title font-semibold">Application details</h2>
            </CardHeader>
            {/* The form's action row runs edge to edge as the card's footer. */}
            <CardContent className="pt-5 [&_.form-actions]:-mx-5 [&_.form-actions]:-mb-5 [&_.form-actions]:border-t [&_.form-actions]:border-border [&_.form-actions]:px-5 [&_.form-actions]:py-4">
              <JobForm companies={companies} cancelHref="/board" />
            </CardContent>
          </section>
        </Card>
      </div>
      <PageHydration />
    </>
  );
}
