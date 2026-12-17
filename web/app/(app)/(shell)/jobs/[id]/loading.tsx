import { Skeleton } from '@shared-ui/Skeleton';
import styles from '@/components/job-detail.module.css';

export default function JobLoading() {
  return (
    <>
      <div className="topbar" aria-hidden="true">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Skeleton width={44} height={14} />
          <Skeleton width={156} height={14} />
        </nav>
        <div className="topbar-actions">
          <Skeleton width={124} height={36} />
        </div>
      </div>
      <div className="content loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <header className="skeleton-stack" aria-hidden="true">
          <Skeleton width={320} height={24} />
          <Skeleton width={220} height={14} style={{ marginTop: 8 }} />
          <Skeleton width={180} height={13} style={{ marginTop: 12 }} />
          <div className="skeleton-stack" style={{ marginTop: 16 }}>
            <Skeleton width={148} height={36} />
          </div>
        </header>
        <div className={styles.workspace}>
          <div className={styles.column} aria-hidden="true">
            <section className="panel">
              <header className={`${styles.head} skeleton-stack`}>
                <Skeleton width={156} height={17} />
              </header>
              <div className="skeleton-stack">
                {[0, 1, 2, 3].map((row) => (
                  <Skeleton key={row} width={row % 2 ? '72%' : '88%'} height={14} />
                ))}
              </div>
            </section>
            <section className="panel">
              <Skeleton width={124} height={17} />
              <div className="skeleton-stack">
                <Skeleton width="62%" />
                <Skeleton width="46%" height={12} />
              </div>
            </section>
          </div>
          <div className={styles.column} aria-hidden="true">
            {[0, 1, 2].map((panel) => (
              <section key={panel} className="panel">
                <Skeleton width={panel === 1 ? 172 : 132} height={17} />
                <div className="skeleton-stack">
                  <Skeleton width="86%" />
                  <Skeleton width={panel === 2 ? '58%' : '72%'} />
                  <Skeleton width="44%" height={12} />
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
