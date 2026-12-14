import type { ReactNode } from 'react';
import { Lockup } from '@shared-ui/brand';
import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';
import { DEMO, type Status } from './demo';

/**
 * Product pictures built from the design kit's components (PR #49) with made-up data. They are
 * pictures, not controls: the frame is hidden from assistive technology and the figure's caption
 * says what it shows, so nothing in them can be focused or pressed.
 */
export function Shot({ label, caption, className = '', children }: { label: string; caption?: string; className?: string; children: ReactNode }) {
  return (
    <figure className={`lp-shot ${className}`}>
      <div className="iz-app lp-shot-frame" aria-hidden="true">{children}</div>
      <figcaption>
        <span className="lp-sr">{label} </span>
        {caption}
      </figcaption>
    </figure>
  );
}

export function Chip({ status, children }: { status: Status; children: ReactNode }) {
  return <span className="iz-chip" data-s={status}>{children}</span>;
}

function Icon({ d }: { d: string }) {
  return (
    <svg className="iz-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const ICON = {
  today: 'M2.5 4.5h11v9h-11zM2.5 7h11M5.5 2.5v3M10.5 2.5v3',
  jobs: 'M2.5 3h3v10h-3zM6.5 3h3v7h-3zM10.5 3h3v5h-3z',
  analytics: 'M2.5 13.5h11M4 11V8M7 11V5M10 11V7M13 11V3.5',
  settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2',
  mail: 'M2 4h12v8.5H2zM2 4.5l6 4.5 6-4.5',
  plus: 'M8 3v10M3 8h10',
};

/** The web app's Today screen, cut off by the hero's fold. */
export function TodayFrame({ locale }: { locale: WaitlistLocale }) {
  const demo = DEMO[locale];
  const t = demo.today;
  return (
    <div className="lp-today">
      <aside className="lp-today-side">
        <Lockup className="lp-today-lockup" />
        <ul className="lp-today-nav">
          <li className="is-current"><Icon d={ICON.today} />{demo.app.today}<span className="iz-count iz-count--attention">3</span></li>
          <li><Icon d={ICON.jobs} />{demo.app.jobs}</li>
          <li><Icon d={ICON.analytics} />{demo.app.analytics}</li>
          <li><Icon d={ICON.settings} />{demo.app.settings}</li>
        </ul>
      </aside>
      <div className="lp-today-main">
        <div className="lp-today-head">
          <div>
            <p className="lp-today-title">{t.title}</p>
            <p className="lp-today-meta">{t.meta}</p>
          </div>
          <span className="iz-btn iz-btn--sm"><Icon d={ICON.plus} />{demo.app.addJob}</span>
        </div>
        <div className="lp-today-grid">
          <ReplyCard locale={locale} />
          <div className="lp-today-col">
            <section className="iz-card lp-card">
              <p className="iz-card-title">{t.schedule}</p>
              <ul className="lp-rows">
                {t.scheduleRows.map((row) => (
                  <li key={row.company}>
                    <span className="lp-row-main">
                      <b>{row.kind}</b>
                      <span>{row.company}</span>
                    </span>
                    {row.due ? <Chip status="attention">{row.when}</Chip> : <span className="lp-row-when">{row.when}</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="iz-card lp-card">
              <p className="iz-card-title">{t.waiting}</p>
              <ul className="lp-rows">
                {t.waitingRows.map((row) => (
                  <li key={row.company}>
                    <span className="lp-row-main">
                      <b>{row.company}</b>
                      <span>{row.role}</span>
                    </span>
                    <span className="lp-row-when">{row.when}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "Replies to check" on Today: also the phone crop of the hero. */
export function ReplyCard({ locale }: { locale: WaitlistLocale }) {
  const demo = DEMO[locale];
  const t = demo.today;
  return (
    <section className="iz-card lp-card lp-replies">
      <p className="iz-card-title">
        {t.replies} <span className="iz-count iz-count--attention">{t.replyRows.length}</span>
      </p>
      <ul className="lp-reply-list">
        {t.replyRows.map((row) => (
          <li key={row.company}>
            <span className="lp-reply-icon"><Icon d={ICON.mail} /></span>
            <span className="lp-row-main">
              <b>{row.company}</b>
              <span>{row.subject}</span>
            </span>
            <span className="lp-reply-decide">
              <span className="lp-suggest">
                {t.suggested} <Chip status={row.status}>{demo.status[row.status as Exclude<Status, 'attention'>]}</Chip>
              </span>
              <span className="lp-reply-actions">
                <span className="iz-btn iz-btn--sm iz-btn--primary">{t.accept}</span>
                <span className="iz-btn iz-btn--sm iz-btn--quiet">{t.ignore}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A German application form after a fill, beside the extension panel's Last fill list. */
export function FormFragment({ locale }: { locale: WaitlistLocale }) {
  const form = DEMO[locale].form;
  return (
    <div className="lp-form">
      <div className="lp-form-page">
        <p className="lp-form-kicker">{form.company}</p>
        <p className="lp-form-title">{form.page}</p>
        <div className="lp-form-grid">
          {form.fields.map((field) => (
            <div key={field.label} className={`lp-field ${field.wide ? 'is-wide' : ''}`} data-state={field.state}>
              <span className="lp-field-label">{field.label}</span>
              {field.kind === 'yesno' ? (
                <span className="lp-yesno">
                  <span className="lp-radio">Ja</span>
                  <span className="lp-radio is-on">Nein</span>
                </span>
              ) : (
                <span className={`lp-input ${field.kind === 'area' ? 'is-area' : ''}`}>{field.value}</span>
              )}
            </div>
          ))}
          <div className="lp-field is-wide lp-consent" data-state="kept">
            <span className="lp-box" />
            <span>{form.consent}</span>
          </div>
          <div className="lp-field is-wide">
            <span className="lp-submit">{form.submit}</span>
          </div>
        </div>
      </div>
      <aside className="lp-panel">
        <p className="lp-panel-title">{form.panel.title}</p>
        <p className="lp-panel-sub">{form.panel.summary}</p>
        <ul className="lp-panel-rows">
          {form.panel.rows.map((row) => (
            <li key={row.label} data-state={row.state}>
              <span className="lp-panel-dot" />
              <span className="lp-panel-label">{row.label}</span>
              <span className="lp-panel-source">{row.source}</span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

export function BoardFragment({ locale }: { locale: WaitlistLocale }) {
  const demo = DEMO[locale];
  return (
    <div className="lp-board">
      {demo.board.columns.map((column) => (
        <div key={column.name} className="lp-column">
          <p className="lp-column-head">
            <span className="iz-dot" data-s={column.status} />
            {column.name}
            <span className="iz-count">{column.cards.length}</span>
          </p>
          {column.cards.map((card) => (
            <div key={card.company} className="lp-job">
              <b>{card.role}</b>
              <span>{card.company}</span>
              <span className="lp-job-meta">{card.meta}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function AnalyticsFragment({ locale }: { locale: WaitlistLocale }) {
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
                <span className="iz-bar-track"><span className="iz-bar-fill" style={{ '--v': week.value / max } as React.CSSProperties} /></span>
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
                  <span style={{ '--v': row.sent / top } as React.CSSProperties} />
                  <span style={{ '--v': row.answered / top } as React.CSSProperties} />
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

export function AgentFragment({ locale }: { locale: WaitlistLocale }) {
  const demo = DEMO[locale];
  return (
    <section className="iz-card lp-card lp-agents">
      <p className="iz-card-title">
        {demo.agents.title} <span className="iz-count iz-count--attention">{demo.agents.rows.length}</span>
      </p>
      <ul className="lp-reply-list">
        {demo.agents.rows.map((row) => (
          <li key={row.detail}>
            <span className="lp-row-main">
              <b>{row.action}</b>
              <span>{row.detail}</span>
            </span>
            <span className="lp-reply-actions">
              <span className="iz-btn iz-btn--sm iz-btn--primary">{demo.today.accept}</span>
              <span className="iz-btn iz-btn--sm iz-btn--quiet">{demo.today.dismiss}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Where each kind of data lives, drawn as three places and the two ways data moves between them. */
export function DataFlow({ locale }: { locale: WaitlistLocale }) {
  const f = COPY[locale].privacy.flow;
  return (
    <div className="lp-flow">
      <div className="lp-node lp-node--browser">
        <p className="lp-node-name">{f.browser.name}</p>
        <p className="lp-node-text">{f.browser.text}</p>
        <ul className="lp-node-items">{f.browser.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>
      <div className="lp-edge" data-dir="right"><span>{f.sync}</span></div>
      <div className="lp-node lp-node--server">
        <p className="lp-node-name">{f.server.name} <span className="lp-tag">{f.server.tag}</span></p>
        <p className="lp-node-text">{f.server.text}</p>
        <ul className="lp-node-items">{f.server.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>
      <div className="lp-flow-side">
        <div className="lp-node lp-node--small">
          <p className="lp-node-name">{f.gmail.name} <span className="lp-tag">{f.gmail.tag}</span></p>
          <p className="lp-node-text">{f.gmail.text}</p>
        </div>
        <div className="lp-node lp-node--small lp-node--dashed">
          <p className="lp-node-name">{f.model.name} <span className="lp-tag">{f.model.tag}</span></p>
          <p className="lp-node-text">{f.model.text}</p>
        </div>
      </div>
    </div>
  );
}
