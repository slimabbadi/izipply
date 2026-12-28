import { Skeleton } from '@shared-ui/Skeleton';

const COLUMNS = [0, 1, 2, 3, 4];
const CARDS = [0, 1, 2];

export default function BoardLoading() {
  return (
    <>
      <div className="topbar page-head compact wide" aria-hidden="true">
        {/* As tall as the title beside its meta line. */}
        <div style={{ height: 21.5, alignItems: 'center' }}>
          <Skeleton width={40} height={17} />
          <Skeleton width={190} height={13} />
        </div>
        <div className="topbar-actions max-desk:hidden">
          <Skeleton width={112} height={36} />
        </div>
      </div>
      <div className="content wide board-content loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className="list-tools" aria-hidden="true">
          <div className="list-toolbar">
            <div className="list-search h-9 pointer-coarse:h-11"><Skeleton width="100%" height="100%" /></div>
            <div className="h-9 w-17 pointer-coarse:h-11"><Skeleton height="100%" /></div>
            <div className="h-9 w-38 pointer-coarse:h-11"><Skeleton height="100%" /></div>
            <div className="h-9 w-28 pointer-coarse:h-12.5"><Skeleton height="100%" /></div>
          </div>
        </div>
        <div className="stage-tabs" aria-hidden="true">
          {COLUMNS.map((stage) => (
            <Skeleton key={stage} width="100%" height={52} style={{ flex: 1, marginBottom: 4 }} />
          ))}
        </div>
        <div className="board" aria-hidden="true">
          {COLUMNS.map((column) => (
            <section key={column} data-current={column === 0 || undefined}>
              <div className="flex h-7 items-center px-1 max-desk:hidden"><Skeleton width={92} height={15} /></div>
              <div className="grid gap-1.5">
                {CARDS.map((card) => (
                  <div key={card} className="skeleton-card min-h-24 pointer-coarse:min-h-28">
                    <Skeleton width="68%" height={15} />
                    <Skeleton width="52%" height={13} />
                    <Skeleton width="40%" height={12} />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
