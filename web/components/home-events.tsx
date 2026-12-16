import Link from 'next/link';
import { setHomeRangeFormAction } from '@/lib/actions';
import { HOME_RANGES } from '@/lib/home-layout';
import type { HomeEventGroup, HomeRange } from '@/lib/home-layout';
import styles from './home-events.module.css';

/**
 * What happened in the chosen range, newest first and grouped by day in the owner's time zone.
 * The range is part of the saved Home layout, so the buttons are a form that saves it on the server.
 */
export function HomeEvents({ range, groups }: { range: HomeRange; groups: HomeEventGroup[] }) {
  const days = (value: HomeRange) => `${value} ${value === 1 ? 'day' : 'days'}`;

  return (
    <section className={`panel ${styles.widget}`} aria-labelledby="events-h">
      <header className={styles.head}>
        <h2 id="events-h" className={styles.title}>Recent events</h2>
        <form action={setHomeRangeFormAction} className={styles.rangeForm}>
          <div className="segmented" role="group" aria-label="Event range">
            {HOME_RANGES.map((value) => (
              <button key={value} type="submit" name="range" value={value} aria-pressed={range === value}>
                {days(value)}
              </button>
            ))}
          </div>
        </form>
      </header>
      {groups.length === 0 ? (
        <div className="empty">
          <p>Nothing happened in the last {days(range)}. Add a job or try a longer range.</p>
          <Link href="/jobs/new" className="btn">Add job</Link>
        </div>
      ) : (
        <div className={styles.groups}>
          {groups.map((group) => (
            <section key={group.day} className={styles.group} aria-labelledby={`events-day-${group.day}`}>
              <h3 id={`events-day-${group.day}`} className={styles.day}>
                <time className="when" dateTime={group.day}>{group.label}</time>
              </h3>
              <ul className="list">
                {group.events.map((event) => (
                  <li key={event.key}>
                    <Link href={event.href} className="line">
                      <span className="who">
                        <strong>{event.label}</strong>
                        <span>{event.detail}</span>
                      </span>
                      <time className="when" dateTime={new Date(event.at).toISOString()}>{event.time}</time>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
