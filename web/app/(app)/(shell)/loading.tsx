import { Skeleton } from '@shared-ui/Skeleton';
import styles from './home.module.css';

export default function Loading() {
  return (
    <>
      <div className="topbar page-head" aria-hidden="true">
        <div className="skeleton-stack">
          <Skeleton width={96} height={24} />
          <Skeleton width={180} height={14} />
        </div>
        <div className="topbar-actions">
          <Skeleton width={112} height={36} />
          <Skeleton width={96} height={36} />
        </div>
      </div>
      <div className="content loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <header className="lede" aria-hidden="true">
          <Skeleton width={320} height={24} />
          <dl className="stats">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="stat">
                <dt><Skeleton width={84} height={13} /></dt>
                <dd><Skeleton width={48} height={30} /></dd>
              </div>
            ))}
          </dl>
        </header>
        <div className={styles.grid}>
          <section className={`panel ${styles.wide}`}>
            <header className={styles.head}>
              <Skeleton width={140} height={15} />
              <Skeleton width={84} height={14} />
            </header>
            <ul className="list">
              {[0, 1, 2].map((i) => (
                <li key={i} className="skeleton-row">
                  <Skeleton width="44%" height={15} />
                  <Skeleton width="30%" height={12} />
                </li>
              ))}
            </ul>
          </section>
          {[0, 1].map((i) => (
            <section key={i} className="panel">
              <header className={styles.head}>
                <Skeleton width={124} height={15} />
                <Skeleton width={72} height={14} />
              </header>
              <div className="skeleton-stack">
                <Skeleton width="74%" />
                <Skeleton width="56%" height={12} />
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
