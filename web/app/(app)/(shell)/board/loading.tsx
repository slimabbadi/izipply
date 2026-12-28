import { Skeleton } from '@shared-ui/Skeleton';

const COLUMNS = [0, 1, 2, 3, 4];
const CARDS = [0, 1, 2];

export default function BoardLoading() {
  return (
    <>
      <div className="topbar page-head compact wide" aria-hidden="true">
        <div className="skeleton-stack">
          <Skeleton width={72} height={24} />
          <Skeleton width={220} height={14} />
        </div>
        <div className="topbar-actions">
          <Skeleton width={104} height={36} />
          <Skeleton width={112} height={36} />
        </div>
      </div>
      <div className="content wide board-content loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className="list-tools" aria-hidden="true">
          <div className="list-toolbar">
            <Skeleton width={280} height={36} />
            <Skeleton width={88} height={30} />
            <Skeleton width={96} height={30} />
            <Skeleton width={108} height={30} />
          </div>
        </div>
        <div className="stage-tabs" aria-hidden="true">
          {COLUMNS.map((stage) => (
            <Skeleton key={stage} width="100%" height={40} style={{ flex: 1 }} />
          ))}
        </div>
        <div className="board" aria-hidden="true">
          {COLUMNS.map((column) => (
            <section key={column} data-current={column === 0 || undefined}>
              <Skeleton width={92} height={15} />
              {CARDS.map((card) => (
                <div key={card} className="skeleton-card">
                  <Skeleton width="68%" height={15} />
                  <Skeleton width="52%" height={13} />
                  <Skeleton width="40%" height={12} />
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
