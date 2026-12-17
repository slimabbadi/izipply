import { Skeleton } from '@shared-ui/Skeleton';

const TABS = [0, 1, 2, 3, 4, 5];
const SETTINGS = [0, 1, 2];

export default function SettingsLoading() {
  return (
    <>
      <div className="topbar page-head narrow" aria-hidden="true">
        <Skeleton width={96} height={24} />
        <Skeleton width={160} height={14} />
      </div>
      <div className="content narrow loading-content" aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className="settings-tabs" aria-hidden="true">
          {TABS.map((i) => <Skeleton key={i} width={86} height={34} />)}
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
