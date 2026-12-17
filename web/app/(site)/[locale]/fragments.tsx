import type { ReactNode } from 'react';
import type { WaitlistLocale } from '@/lib/waitlist';
import { PICTURE_DATA } from './picture-data';
import { AnalyticsView } from './picture-parts';

/**
 * Product pictures built from the design kit's components (PR #49) with made-up data. They are
 * pictures, not controls: the frame is hidden from assistive technology and the figure's caption
 * says what it shows, so nothing in them can be focused or pressed. The landing hero passes
 * `interactive` so its real Home widgets stay reachable.
 */
export function Shot({ label, caption, className = '', interactive = false, children }: { label: string; caption?: string; className?: string; interactive?: boolean; children: ReactNode }) {
  return (
    <figure className={`lp-shot ${className}`}>
      <div className="iz-app lp-shot-frame" aria-hidden={interactive ? undefined : true}>{children}</div>
      <figcaption>
        <span className="lp-sr">{label} </span>
        {caption}
      </figcaption>
    </figure>
  );
}

/** A German application form after a fill, beside the extension panel's Last fill list. */
export function FormFragment({ locale }: { locale: WaitlistLocale }) {
  const form = PICTURE_DATA[locale].form;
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
  const picture = PICTURE_DATA[locale];
  return (
    <div className="lp-board">
      {picture.board.columns.map((column) => (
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
  return <AnalyticsView locale={locale} />;
}

export function AgentFragment({ locale }: { locale: WaitlistLocale }) {
  const picture = PICTURE_DATA[locale];
  return (
    <section className="iz-card lp-card lp-agents">
      <p className="iz-card-title">
        {picture.agents.title} <span className="iz-count iz-count--attention">{picture.agents.rows.length}</span>
      </p>
      <ul className="lp-reply-list">
        {picture.agents.rows.map((row) => (
          <li key={row.detail}>
            <span className="lp-row-main">
              <b>{row.action}</b>
              <span>{row.detail}</span>
            </span>
            <span className="lp-reply-actions">
              <span className="iz-btn iz-btn--sm iz-btn--primary">{picture.today.accept}</span>
              <span className="iz-btn iz-btn--sm iz-btn--quiet">{picture.today.dismiss}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
