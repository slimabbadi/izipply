import type { CSSProperties, ReactNode } from 'react';
import type { WaitlistLocale } from '@/lib/waitlist';
import { DEMO, type Status } from './demo';

/** Small pieces shared by the static product pictures and the interactive demo. */

export function Chip({ status, children }: { status: Status; children: ReactNode }) {
  return <span className="iz-chip" data-s={status}>{children}</span>;
}

export function Icon({ d }: { d: string }) {
  return (
    <svg className="iz-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const ICON = {
  today: 'M2.5 4.5h11v9h-11zM2.5 7h11M5.5 2.5v3M10.5 2.5v3',
  jobs: 'M2.5 3h3v10h-3zM6.5 3h3v7h-3zM10.5 3h3v5h-3z',
  analytics: 'M2.5 13.5h11M4 11V8M7 11V5M10 11V7M13 11V3.5',
  settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2',
  mail: 'M2 4h12v8.5H2zM2 4.5l6 4.5 6-4.5',
  plus: 'M8 3v10M3 8h10',
  reset: 'M3.5 8a4.5 4.5 0 1 1 1.3 3.2M3.5 11.5V8.5h3',
};

export function AnalyticsView({ locale }: { locale: WaitlistLocale }) {
  const a = DEMO[locale].analytics;
  const max = Math.max(...a.weeks.map((week) => week.value));
  const top = Math.max(...a.sourceRows.map((row) => row.sent));
  return (
    <div className="lp-analytics">
      <div className="lp-analytics-head">
        <p className="iz-card-title">{a.title}</p>
        <span className="iz-btn iz-btn--sm">{a.range}</span>
      </div>
      <dl className="iz-kpis">
        {a.kpis.map((kpi) => (
          <div key={kpi.label}>
            <dt>{kpi.label}</dt>
            <dd>{kpi.value}</dd>
            <dd>{kpi.sub}</dd>
          </div>
        ))}
      </dl>
      <div className="lp-analytics-split">
        <div>
          <p className="lp-mini-title">{a.perWeek}</p>
          <ol className="iz-bars">
            {a.weeks.map((week, i) => (
              <li key={week.label} className="iz-bar" aria-current={i === a.weeks.length - 1 ? 'true' : undefined}>
                <span className="iz-bar-track"><span className="iz-bar-fill" style={{ '--v': week.value / max } as CSSProperties} /></span>
                <span className="iz-bar-label">{week.label}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <p className="lp-mini-title">{a.sources}</p>
          <ul className="lp-sources">
            {a.sourceRows.map((row) => (
              <li key={row.name}>
                <span className="lp-source-name">{row.name}</span>
                <span className="lp-source-bar">
                  <span style={{ '--v': row.sent / top } as CSSProperties} />
                  <span style={{ '--v': row.answered / top } as CSSProperties} />
                </span>
                <span className="lp-source-num">{row.answered}/{row.sent}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
