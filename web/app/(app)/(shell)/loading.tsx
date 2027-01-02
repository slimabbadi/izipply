import { Skeleton } from '@shared-ui/Skeleton';
import { PageHeadSkeleton } from '@/components/page-head-skeleton';
import styles from './home.module.css';

export default function Loading() {
  return (
    <>
      <PageHeadSkeleton title={46} meta={[125]} className={styles.head}>
        <Skeleton width={64} height={13} />
      </PageHeadSkeleton>
      <div className={`content loading-content ${styles.page}`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        {[3, 4].map((rows) => (
          <section key={rows} aria-hidden="true">
            <Skeleton width={140} height={15} />
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="skeleton-row">
                <Skeleton width="44%" height={15} />
                <Skeleton width="30%" height={12} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
