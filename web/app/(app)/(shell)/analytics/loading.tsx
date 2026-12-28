import { Skeleton } from '@shared-ui/Skeleton';
import { PageHeadSkeleton } from '@/components/page-head-skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import styles from './analytics.module.css';

export default function AnalyticsLoading() {
  return (
    <>
      <PageHeadSkeleton title={82} meta={[240, 120]}>
        <div className="topbar-actions h-9 w-18 pointer-coarse:h-11"><Skeleton width="100%" height="100%" /></div>
      </PageHeadSkeleton>
      <div className={`content ${styles.page} loading-content`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <header className={styles.lede} aria-hidden="true">
          <div className={styles.controls}>
            <div className={styles.viewControls}>
              <div className="h-8.5 w-76 max-desk:w-full pointer-coarse:h-12.5"><Skeleton height="100%" /></div>
              <div className="h-8.5 w-55 max-desk:w-full pointer-coarse:h-12.5"><Skeleton height="100%" /></div>
            </div>
            <div className={styles.range}>
              {/* The dates carry a label above the field. */}
              {[0, 1].map((i) => (
                <div key={i} className="flex h-15.75 w-34 flex-col justify-between pointer-coarse:h-17.75">
                  <Skeleton width={34} height={13} />
                  <div className="h-9 pointer-coarse:h-11"><Skeleton height="100%" /></div>
                </div>
              ))}
              <div className="h-9 w-16 pointer-coarse:h-11"><Skeleton height="100%" /></div>
            </div>
          </div>
        </header>
        <dl className="stats" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stat">
              <dt><Skeleton width={84} height={13} /></dt>
              <dd><Skeleton width={64} height={30} /></dd>
            </div>
          ))}
        </dl>
        <Card asChild aria-hidden="true">
          <section>
            <CardHeader className="skeleton-stack border-b border-border">
              <Skeleton width={148} height={15} />
              <Skeleton width="64%" height={13} />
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
