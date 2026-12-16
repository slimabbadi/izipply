'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { setHomeRangeAction } from '@/lib/actions';
import { HOME_RANGES } from '@/lib/home-layout';
import type { HomeEventGroup, HomeRange } from '@/lib/home-layout';
import styles from './home-events.module.css';

/**
 * What happened in the chosen range, newest first and grouped by day in the owner's time zone.
 * The range is part of the saved Home layout, so changing it is a server action like Customize.
 */
export function HomeEvents({ range, groups }: { range: HomeRange; groups: HomeEventGroup[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<HomeRange>(range);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();

  useEffect(() => {
    setSelected(range);
  }, [range]);

  const choose = (value: HomeRange) => {
    if (busy || value === selected) return;
    setError('');
    setSelected(value);
    start(async () => {
      try {
        const result = await setHomeRangeAction(value);
        if (!result.ok) {
          setSelected(range);
          setError(result.message);
          return;
        }
        router.refresh();
      } catch (failure) {
        console.error('izipply: changing the Home event range failed:', failure);
        setSelected(range);
        setError('That range couldn’t be saved. Check your connection and try again.');
      }
    });
  };

  const days = (value: HomeRange) => `${value} ${value === 1 ? 'day' : 'days'}`;

  return (
    <section className={`panel ${styles.widget}`} aria-labelledby="events-h" aria-busy={busy || undefined}>
      <header className={styles.head}>
        <h2 id="events-h" className={styles.title}>Recent events</h2>
        <div className="segmented" role="group" aria-label="Event range">
          {HOME_RANGES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={selected === value}
              disabled={busy}
              onClick={() => choose(value)}
            >
              {days(value)}
            </button>
          ))}
        </div>
      </header>
      {error && <p role="alert" className="problem">{error}</p>}
      {groups.length === 0 ? (
        <div className="empty">
          <p>Nothing happened in the last {days(range)}. Add a job or try a longer range.</p>
          <Link href="/jobs/new" className="btn">Add job</Link>
        </div>
      ) : (
        <div className={styles.groups}>
          {groups.map((group) => (
            <section key={group.day} className={styles.group} aria-labelledby={`events-day-${group.day}`}>
              <h3 id={`events-day-${group.day}`} className={styles.day}>{group.label}</h3>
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
