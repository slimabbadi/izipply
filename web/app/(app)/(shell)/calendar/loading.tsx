import { Skeleton } from '@shared-ui/Skeleton';
import { PageHeadSkeleton } from '@/components/page-head-skeleton';
import styles from '@/components/calendar.module.css';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKS = [0, 1, 2, 3, 4, 5];

export default function CalendarLoading() {
  return (
    <>
      <PageHeadSkeleton title={132} meta={[156]} className={styles.header} titleClass={styles.headTitle}>
        <div className={styles.headActions}>
          <div className="h-9 w-36 pointer-coarse:h-11 pointer-coarse:w-40"><Skeleton height="100%" /></div>
          <div className={`${styles.viewSwitch} h-9 min-w-42 pointer-coarse:h-12.5`}><Skeleton height="100%" /></div>
          <div className="h-9 w-22 pointer-coarse:h-11"><Skeleton height="100%" /></div>
          <div className={`${styles.addButton} h-9 w-29 pointer-coarse:h-11`}><Skeleton height="100%" /></div>
        </div>
      </PageHeadSkeleton>
      <div className={`content ${styles.page} loading-content`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className={styles.month} aria-hidden="true">
          <div className={styles.weekdays}>
            {DAYS.map((i) => (
              <div key={i} className={styles.weekday}><Skeleton width={24} height={10} /></div>
            ))}
          </div>
          {WEEKS.map((week) => (
            <div key={week} className={styles.weekRow}>
              {DAYS.map((day) => (
                <div key={day} className={styles.day}>
                  <Skeleton width={20} height={20} style={{ borderRadius: '50%' }} />
                  <Skeleton width="80%" height={12} />
                  <Skeleton width="60%" height={12} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
