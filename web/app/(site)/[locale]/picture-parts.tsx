import type { CSSProperties } from 'react';
import type { WaitlistLocale } from '@/lib/waitlist';
import { PICTURE_DATA } from './picture-data';

/** The analytics picture on the landing page. */
export function AnalyticsView({ locale }: { locale: WaitlistLocale }) {
  const a = PICTURE_DATA[locale].analytics;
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
