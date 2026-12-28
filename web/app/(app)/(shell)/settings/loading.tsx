import { Skeleton } from '@shared-ui/Skeleton';
import { PageHeadSkeleton } from '@/components/page-head-skeleton';

const TABS = [0, 1, 2, 3, 4, 5];
const SETTINGS = [0, 1, 2];

export default function SettingsLoading() {
  return (
    <>
      <PageHeadSkeleton title={68} className="narrow">
        <Skeleton width={230} height={13} />
      </PageHeadSkeleton>
      <div className="content narrow loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className="settings-tabs" aria-hidden="true">
          {TABS.map((i) => (
            <div key={i} className="h-8.5 w-21.5 max-desk:w-auto pointer-coarse:h-11"><Skeleton height="100%" /></div>
          ))}
        </div>
        <div className="settings-panel" aria-hidden="true">
          {SETTINGS.map((i) => (
            <section key={i} className="setting">
              <div className="setting-body">
                <div className="skeleton-stack">
                  <Skeleton width={152} height={15} />
                  <Skeleton width="78%" />
                  <Skeleton width={i === 0 ? '48%' : '64%'} height={12} />
                </div>
              </div>
              {i > 0 && (
                <div className="setting-foot">
                  <Skeleton width={112} height={36} />
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
