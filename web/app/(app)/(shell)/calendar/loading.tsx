import { Skeleton } from '@shared-ui/Skeleton';
import styles from '@/components/calendar.module.css';

const FILTERS = [0, 1, 2, 3, 4, 5, 6];
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKS = [0, 1, 2, 3, 4, 5];

export default function CalendarLoading() {
  return (
    <>
      <div className={`topbar page-head ${styles.header}`} aria-hidden="true">
        <div className={styles.headMain}>
          <Skeleton width={52} height={56} />
          <div className={`${styles.titleBlock} skeleton-stack`}>
            <Skeleton width={232} height={24} />
            <Skeleton width={168} height={14} />
          </div>
        </div>
        <div className={styles.headActions}>
          <Skeleton width={126} height={36} />
          <Skeleton width={128} height={36} />
          <Skeleton width={112} height={36} />
        </div>
      </div>
      <div className={`content ${styles.page} loading-content`} aria-busy="true">
        <p role="status" className="sr-only">Loading…</p>
        <div className={styles.filters} aria-hidden="true">
          {FILTERS.map((i) => <Skeleton key={i} width={82} height={30} />)}
        </div>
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
