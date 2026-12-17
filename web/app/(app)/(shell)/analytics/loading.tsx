import { Skeleton } from '@shared-ui/Skeleton';
import styles from './analytics.module.css';

export default function AnalyticsLoading() {
  return (
    <>
      <div className="topbar page-head" aria-hidden="true">
        <div className="skeleton-stack">
          <Skeleton width={112} height={24} />
          <Skeleton width={280} height={14} />
        </div>
        <div className="topbar-actions">
          <Skeleton width={84} height={36} />
        </div>
      </div>
      <div className={`content ${styles.page} loading-content`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <header className={styles.lede} aria-hidden="true">
          <div className={styles.controls}>
            <div className={styles.viewControls}>
              <Skeleton width={224} height={32} />
              <Skeleton width={160} height={32} />
            </div>
            <div className={styles.range}>
              <Skeleton width={150} height={36} />
              <Skeleton width={150} height={36} />
              <Skeleton width={64} height={36} />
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
        <section className={styles.panel} aria-hidden="true">
          <div className={`${styles.panelHead} skeleton-stack`}>
            <Skeleton width={148} height={15} />
            <Skeleton width="64%" height={13} />
          </div>
          <Skeleton width="100%" height={208} />
        </section>
        <div className={styles.grid} aria-hidden="true">
          {[0, 1].map((i) => (
            <section key={i} className={styles.panel}>
              <div className={`${styles.panelHead} skeleton-stack`}>
                <Skeleton width={150} height={15} />
                <Skeleton width="58%" height={13} />
              </div>
              <div className="skeleton-stack">
                {[0, 1, 2, 3].map((row) => (
                  <Skeleton key={row} width={row % 2 ? '72%' : '88%'} height={14} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
