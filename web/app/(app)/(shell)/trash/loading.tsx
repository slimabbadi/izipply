import { Skeleton } from '@shared-ui/Skeleton';

const ROWS = [0, 1, 2];

export default function TrashLoading() {
  return (
    <>
      <div className="topbar narrow" aria-hidden="true">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Skeleton width={58} height={14} />
          <Skeleton width={84} height={14} />
        </nav>
      </div>
      <div className="content narrow loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <Skeleton width="72%" height={14} />
        <div className="row" aria-hidden="true">
          <Skeleton width={118} height={36} />
        </div>
        <div className="replies" aria-hidden="true">
          {ROWS.map((row) => (
            <section key={row} className="reply">
              <header>
                <Skeleton width={row === 1 ? 190 : 156} height={17} />
                <Skeleton width={120} height={13} />
              </header>
              <div className="skeleton-stack">
                <Skeleton width="52%" />
                <Skeleton width="68%" height={12} />
              </div>
              <div className="row">
                <Skeleton width={78} height={36} />
                <Skeleton width={108} height={36} />
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
