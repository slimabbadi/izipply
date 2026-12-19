import { Skeleton } from '@shared-ui/Skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

const ROWS = [0, 1, 2];

export default function TrashLoading() {
  return (
    <>
      <div className="topbar narrow" aria-hidden="true">
        <div className="crumbs">
          <Skeleton width={58} height={14} />
          <Skeleton width={84} height={14} />
        </div>
      </div>
      <div className="content narrow loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <Card asChild aria-hidden="true">
          <section data-trash-skeleton>
            <CardHeader className="skeleton-stack border-b border-border">
              <Skeleton width={120} height={15} />
              <Skeleton width="72%" height={13} />
            </CardHeader>
            <CardContent className="p-0">
              {ROWS.map((row) => (
                <div key={row} className="flex items-center gap-3 border-b border-border px-5 py-4 last:border-b-0">
                  <Skeleton width={32} height={32} />
                  <div className="skeleton-stack min-w-0 flex-1">
                    <Skeleton width={row === 1 ? 190 : 156} height={14} />
                    <Skeleton width="52%" height={12} />
                  </div>
                  <Skeleton width={78} height={36} />
                </div>
              ))}
            </CardContent>
          </section>
        </Card>
      </div>
    </>
  );
}
