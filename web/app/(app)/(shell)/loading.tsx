import { Skeleton } from '@shared-ui/Skeleton';
import { Card } from '@/components/ui/card';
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
          <Skeleton width={96} height={36} />
          <Skeleton width={112} height={36} />
        </div>
      </div>
      <div className="content loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <Card className="lede flex flex-wrap items-center justify-between gap-5 p-5" aria-hidden="true">
          <div className="skeleton-stack">
            <Skeleton width={220} height={20} />
            <Skeleton width={300} height={14} />
          </div>
          <Skeleton width={128} height={36} />
        </Card>
        <div className={styles.grid} aria-hidden="true">
          <Card className={styles.wide}>
            <div className="px-5 pt-5 pb-4"><Skeleton width={140} height={15} /></div>
            <ul className="list rounded-none border-x-0 border-b-0 bg-transparent">
              {[0, 1, 2].map((i) => (
                <li key={i} className="skeleton-row">
                  <Skeleton width="44%" height={15} />
                  <Skeleton width="30%" height={12} />
                </li>
              ))}
            </ul>
          </Card>
          <dl className={`stats ${styles.wide}`}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="stat">
                <dt><Skeleton width={84} height={13} /></dt>
                <dd><Skeleton width={48} height={30} /></dd>
              </div>
            ))}
          </dl>
          {[0, 1].map((i) => (
            <Card key={i} className="gap-4 p-5">
              <Skeleton width={124} height={15} />
              <div className="skeleton-stack">
                <Skeleton width="74%" />
                <Skeleton width="56%" height={12} />
              </div>
            </Card>
          ))}
        </div>
      </div>
    </>
  );
}
