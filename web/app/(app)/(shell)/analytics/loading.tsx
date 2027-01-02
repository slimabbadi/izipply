import { Skeleton } from '@shared-ui/Skeleton';
import { PageHeadSkeleton } from '@/components/page-head-skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import styles from './analytics.module.css';

export default function AnalyticsLoading() {
  return (
    <>
      <PageHeadSkeleton title={82} meta={[200]}>
        <div className="topbar-actions h-9 w-18 pointer-coarse:h-11"><Skeleton width="100%" height="100%" /></div>
      </PageHeadSkeleton>
      <div className={`content ${styles.page} loading-content`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className={styles.controls} aria-hidden="true">
          <div className="h-8.5 w-95 max-desk:w-full pointer-coarse:h-12.5"><Skeleton height="100%" /></div>
        </div>
        <dl className={`stats ${styles.strip}`} aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stat">
              <dt className="flex h-5 items-center"><Skeleton width={84} height={13} /></dt>
              <dd className="h-5.5"><Skeleton width={64} height={20} /></dd>
            </div>
          ))}
        </dl>
        <Card asChild aria-hidden="true">
          <section>
            <CardHeader className="border-b border-border">
              <div className="flex h-8.5 items-center pointer-coarse:h-12.5"><Skeleton width={110} height={15} /></div>
            </CardHeader>
            <CardContent className="pt-5"><Skeleton width="100%" height={208} /></CardContent>
          </section>
        </Card>
        <div className={styles.grid} aria-hidden="true">
          {[0, 1].map((i) => (
            <Card asChild key={i}>
              <section>
                <CardHeader className="skeleton-stack border-b border-border">
                  <Skeleton width={150} height={15} />
                  <Skeleton width="58%" height={13} />
                </CardHeader>
                <CardContent className="skeleton-stack pt-5">
                  {[0, 1, 2, 3].map((row) => (
                    <Skeleton key={row} width={row % 2 ? '72%' : '88%'} height={14} />
                  ))}
                </CardContent>
              </section>
            </Card>
          ))}
        </div>
      </div>
    </>
  );
}
