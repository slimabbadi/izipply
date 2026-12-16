import type { ReactNode } from 'react';
import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';
import { DEMO, type Status } from './demo';
import { DemoApp } from './demo-app';
import { AnalyticsView, Chip, ICON, Icon } from './demo-parts';

export { Chip };

/**
 * Product pictures built from the design kit's components (PR #49) with made-up data. They are
 * pictures, not controls: the frame is hidden from assistive technology and the figure's caption
 * says what it shows, so nothing in them can be focused or pressed. The interactive demo passes
 * `interactive` so its real buttons stay reachable.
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

/** The web app's Home screen in the hero: a small interactive demo, cut off by the fold. */
export function TodayFrame({ locale }: { locale: WaitlistLocale }) {
  return <DemoApp key={locale} locale={locale} variant="hero" />;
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
  return <AnalyticsView locale={locale} />;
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
