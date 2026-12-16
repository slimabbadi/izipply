import Link from 'next/link';
import { HomeRange } from '@/components/home-range';
import type { HomeEvent, HomeEventGroup, HomeRange as Range } from '@/lib/home-layout';
import styles from './home-events.module.css';

const TITLE_PREFIX: Partial<Record<HomeEvent['kind'], string>> = {
  status: 'Moved to ',
  reply: 'Reply filed: ',
};

/** The status word in an event title carries its status chip; events without a status stay plain. */
function EventTitle({ event }: { event: HomeEvent }) {
  const prefix = TITLE_PREFIX[event.kind];
  if (!event.status || !prefix || !event.label.startsWith(prefix)) return event.label;
  return (
    <>
      {prefix}
      <b className={`status s-${event.status}`} data-status={event.status}>{event.label.slice(prefix.length)}</b>
    </>
  );
}

/**
 * What happened in the chosen range, newest first and grouped by day in the owner's time zone.
 * The range is part of the saved Home layout, so the buttons are a form that saves it on the server.
 */
export function HomeEvents({ range, groups }: { range: Range; groups: HomeEventGroup[] }) {
  const days = (value: Range) => `${value} ${value === 1 ? 'day' : 'days'}`;

  return (
    <section className={`panel ${styles.widget}`} aria-labelledby="events-h">
      <header className={styles.head}>
        <h2 id="events-h" className={styles.title}>Recent events</h2>
        <HomeRange range={range} />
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
                        <strong className={styles.eventTitle}><EventTitle event={event} /></strong>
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
