import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY, type DiagramStatus, type DiagramStep } from './copy';

/**
 * The high-level home diagram and the three detailed how-it-works diagrams. Server components with
 * no client JavaScript: the cards are an
 * ordered list, the arrows are decorative SVG paths, and the titles, subtitles and figcaptions come
 * from copy.ts in both languages. `theme` selects the light look of the reference or the site's
 * dark look; the public site always renders dark, while the README renders are generated in both.
 */
export type DiagramTheme = 'light' | 'dark';

const ICON = {
  user: 'M8 8.2a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM3.2 13.5c.6-2.4 2.5-3.6 4.8-3.6s4.2 1.2 4.8 3.6',
  form: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8h4M6 10.5h4',
  sparkle: 'm8 2.2 1.5 3.9 3.9 1.5-3.9 1.5L8 13l-1.5-3.9L2.6 7.6l3.9-1.5z',
  send: 'M2.8 2.8 13.2 7l-4 1.6-1.6 4z',
  board: 'M3 3h2.6v10H3zM6.7 3h2.6v7H6.7zM10.4 3H13v5h-2.6z',
  mail: 'M2 4h12v8.5H2zM2 4.5l6 4.5 6-4.5',
  server: 'M3 3h10v4H3zM3 9h10v4H3zM5 5h.01M5 11h.01M11.5 5h.01M11.5 11h.01',
  inbox: 'M2 9.5 3.5 3h9L14 9.5v3.5H2zM2 9.5h3l1 1.5h4l1-1.5h3',
  lock: 'M5 7V5.5a3 3 0 0 1 6 0V7M3.5 7h9v6.5h-9z',
  extension: 'M3 4h3.2a1.6 1.6 0 1 1 3.2 0H13v3.2a1.6 1.6 0 1 1 0 3.2V13H3z',
  window: 'M2.5 3.5h11v9h-11zM2.5 6h11M4.5 4.75h.01M6 4.75h.01',
  model: 'M5.5 5.5h5v5h-5zM6.5 3v2.5M9.5 3v2.5M6.5 10.5V13M9.5 10.5V13M3 6.5h2.5M3 9.5h2.5M10.5 6.5H13M10.5 9.5H13',
} as const;

function TileIcon({ d }: { d: string }) {
  return (
    <svg className="lp-dgm-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function Tile({ icon, tone = 'plain', status }: { icon: string; tone?: 'plain' | 'accent' | 'status'; status?: DiagramStatus }) {
  return (
    <span className={`lp-dgm-tile${tone === 'plain' ? '' : ` lp-dgm-tile--${tone}`}`} data-s={status} aria-hidden="true">
      <TileIcon d={icon} />
    </span>
  );
}

function DownArrow() {
  return (
    <svg className="lp-dgm-down" viewBox="0 0 20 28" width="20" height="28" aria-hidden="true">
      <path d="M10 1v24m0 0-5-5m5 5 5-5" />
    </svg>
  );
}

interface CardProps {
  step: DiagramStep;
  icon: string;
  tone?: 'plain' | 'accent' | 'status';
  status?: DiagramStatus;
  tag?: string;
  children?: React.ReactNode;
}

function Card({ step, icon, tone = 'plain', status, tag, children }: CardProps) {
  return (
    <div className="lp-dgm-card">
      <Tile icon={icon} tone={tone} status={status} />
      <p className="lp-dgm-name">
        {step.name}
        {tag && <span className="lp-dgm-tag">{tag}</span>}
      </p>
      <p className="lp-dgm-text">{step.text}</p>
      {children}
    </div>
  );
}

function Edge({ className, children }: { className: string; children: string }) {
  return <span className={`lp-dgm-edge ${className}`} aria-hidden="true">{children}</span>;
}

function Loop({ label, back }: { label: string; back: string }) {
  return (
    <p className="lp-dgm-loop">
      <span className="lp-dgm-loop-back">{back}: </span>
      {label}
    </p>
  );
}

function Shell({
  locale,
  theme,
  kind,
  title,
  subtitle,
  caption,
  arrows,
  viewBox = '0 0 1000 536',
  children,
}: {
  locale: WaitlistLocale;
  theme: DiagramTheme;
  kind: 'fill' | 'replies' | 'data' | 'overview';
  title: string;
  subtitle: string;
  caption: string;
  arrows: React.ReactNode;
  viewBox?: string;
  children: React.ReactNode;
}) {
  return (
    <figure className={`lp-dgm lp-dgm--${kind}`} data-diagram={kind} data-theme={theme} lang={locale}>
      <div className="lp-dgm-head">
        <h3 className="lp-dgm-title">{title}</h3>
        <p className="lp-dgm-sub">{subtitle}</p>
      </div>
      <div className="lp-dgm-stage">
        <svg className="lp-dgm-arrows" viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {arrows}
        </svg>
        {children}
      </div>
      <figcaption className="lp-sr">{caption}</figcaption>
    </figure>
  );
}

/** The home page's one high-level diagram: extension, your board, replies from Gmail, in one row. */
export function OverviewDiagram({ locale, theme = 'dark' }: { locale: WaitlistLocale; theme?: DiagramTheme }) {
  const c = COPY[locale].overview;
  const [extension, board, replies] = c.steps as [DiagramStep, DiagramStep, DiagramStep];
  return (
    <Shell
      locale={locale}
      theme={theme}
      kind="overview"
      title={c.title}
      subtitle={c.subtitle}
      caption={c.caption}
      viewBox="0 0 1000 240"
      arrows={
        <>
          <path className="lp-dgm-arrow" d="M 304 116 C 326 116 330 116 344 116" />
          <path className="lp-dgm-arrowhead" d="M 338 111 L 348 116 L 338 121" />
          <path className="lp-dgm-arrow" d="M 650 116 C 672 116 676 116 690 116" />
          <path className="lp-dgm-arrowhead" d="M 684 111 L 694 116 L 684 121" />
        </>
      }
    >
      <ol className="lp-dgm-steps">
        <li className="lp-dgm-step" data-step="1">
          <Card step={extension} icon={ICON.extension} />
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="2">
          <Card step={board} icon={ICON.board} tone="accent" />
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="3">
          <Card step={replies} icon={ICON.mail} />
          <DownArrow />
        </li>
      </ol>
      <Loop label={c.loop} back={c.loopBack} />
    </Shell>
  );
}

/** Diagram 1: filling a form, from the local details to the board. */
export function FillDiagram({ locale, theme = 'dark' }: { locale: WaitlistLocale; theme?: DiagramTheme }) {
  const c = COPY[locale].diagrams.fill;
  const [details, form, fill, send, board] = c.steps as [DiagramStep, DiagramStep, DiagramStep, DiagramStep, DiagramStep];
  return (
    <Shell
      locale={locale}
      theme={theme}
      kind="fill"
      title={c.title}
      subtitle={c.subtitle}
      caption={c.caption}
      arrows={
        <>
          <path className="lp-dgm-arrow" d="M 200 112 C 226 112 230 132 252 132" />
          <path className="lp-dgm-arrowhead" d="M 247 127 L 256 132 L 247 137" />
          <path className="lp-dgm-arrow" d="M 200 392 C 226 392 230 372 252 372" />
          <path className="lp-dgm-arrowhead" d="M 247 367 L 256 372 L 247 377" />
          <path className="lp-dgm-arrow" d="M 504 142 C 530 142 534 146 555 146" />
          <path className="lp-dgm-arrowhead" d="M 551 141 L 560 146 L 551 151" />
          <path className="lp-dgm-arrow" d="M 736 132 C 760 132 764 146 787 146" />
          <path className="lp-dgm-arrowhead" d="M 783 141 L 792 146 L 783 151" />
          <path className="lp-dgm-arrow lp-dgm-arrow--loop" d="M 976 200 C 988 200 990 207 990 218 L 990 498 Q 990 516 972 516 L 28 516 Q 10 516 10 498 L 10 108 Q 10 90 28 90 L 21 90" />
          <path className="lp-dgm-arrowhead" d="M 14 85 L 24 90 L 14 95" />
        </>
      }
    >
      <Edge className="lp-dgm-edge--fill-german">{c.edges.german}</Edge>
      <Edge className="lp-dgm-edge--fill-source">{c.edges.source}</Edge>
      <Edge className="lp-dgm-edge--fill-send">{c.edges.send}</Edge>
      <ol className="lp-dgm-steps">
        <li className="lp-dgm-step" data-step="1">
          <Card step={details} icon={ICON.user} />
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="2">
          <Card step={form} icon={ICON.form} />
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="3">
          <Card step={fill} icon={ICON.sparkle} tone="accent">
            <div className="lp-dgm-code">
              <p className="lp-dgm-code-title">{c.lastFill.title}</p>
              <ul className="lp-dgm-code-rows">
                {c.lastFill.rows.map((row) => (
                  <li key={row.label} className="lp-dgm-code-row" data-state={row.state}>
                    <span className="lp-dgm-code-dot" aria-hidden="true" />
                    <span className="lp-dgm-code-label">{row.label}</span>
                    <span className="lp-dgm-code-source">{row.source}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="4">
          <Card step={send} icon={ICON.send} tone="accent">
            <p className="lp-dgm-pill">
              <span className="lp-dgm-pill-dot" aria-hidden="true" />
              {c.sendPill}
            </p>
          </Card>
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="5">
          <Card step={board} icon={ICON.board} tone="status" status={c.boardStatus.key}>
            <span className="lp-dgm-chip" data-s={c.boardStatus.key}>{c.boardStatus.label}</span>
          </Card>
          <DownArrow />
        </li>
      </ol>
      <aside className="lp-dgm-trust">
        <p className="lp-dgm-trust-title">{c.trust.title}</p>
        <p className="lp-dgm-trust-text">{c.trust.text}</p>
      </aside>
      <Loop label={c.loop} back={c.loopBack} />
    </Shell>
  );
}

/** Diagram 2: replies from Gmail, sorted on the server and filed on accept. */
export function RepliesDiagram({ locale, theme = 'dark' }: { locale: WaitlistLocale; theme?: DiagramTheme }) {
  const c = COPY[locale].diagrams.replies;
  const [gmail, worker, check, board] = c.steps as [DiagramStep, DiagramStep, DiagramStep, DiagramStep];
  return (
    <Shell
      locale={locale}
      theme={theme}
      kind="replies"
      title={c.title}
      subtitle={c.subtitle}
      caption={c.caption}
      arrows={
        <>
          <path className="lp-dgm-arrow" d="M 200 134 C 226 134 230 146 252 146" />
          <path className="lp-dgm-arrowhead" d="M 247 141 L 256 146 L 247 151" />
          <path className="lp-dgm-arrow" d="M 504 120 C 530 120 534 146 555 146" />
          <path className="lp-dgm-arrowhead" d="M 551 141 L 560 146 L 551 151" />
          <path className="lp-dgm-arrow" d="M 736 134 C 760 134 764 146 787 146" />
          <path className="lp-dgm-arrowhead" d="M 783 141 L 792 146 L 783 151" />
          <path className="lp-dgm-arrow lp-dgm-arrow--loop" d="M 976 200 C 988 200 990 207 990 218 L 990 498 Q 990 516 972 516 L 28 516 Q 10 516 10 498 L 10 108 Q 10 90 28 90 L 21 90" />
          <path className="lp-dgm-arrowhead" d="M 14 85 L 24 90 L 14 95" />
        </>
      }
    >
      <Edge className="lp-dgm-edge--replies-gmail">{c.edges.readOnly}</Edge>
      <Edge className="lp-dgm-edge--replies-worker">{c.edges.sorted}</Edge>
      <Edge className="lp-dgm-edge--replies-accept">{c.edges.accept}</Edge>
      <ol className="lp-dgm-steps">
        <li className="lp-dgm-step" data-step="1">
          <Card step={gmail} icon={ICON.mail} tag={c.gmailTag} />
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="2">
          <Card step={worker} icon={ICON.server} tone="accent">
            <div className="lp-dgm-code">
              <ul className="lp-dgm-code-rows">
                {c.sorts.map((row) => (
                  <li key={row.kind} className="lp-dgm-code-row" data-s={row.key}>
                    <span className="lp-dgm-code-dot" aria-hidden="true" />
                    <span className="lp-dgm-code-label">{row.kind}</span>
                    <span className="lp-dgm-sort-status">{row.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="3">
          <Card step={check} icon={ICON.inbox} tone="accent">
            <span className="lp-dgm-actions">
              <span className="lp-dgm-action-accept">{c.actions.accept}</span>
              <span className="lp-dgm-action-ignore">{c.actions.ignore}</span>
            </span>
          </Card>
          <DownArrow />
        </li>
        <li className="lp-dgm-step" data-step="4">
          <Card step={board} icon={ICON.board} tone="status" status={c.boardStatus.key}>
            <span className="lp-dgm-chip" data-s={c.boardStatus.key}>{c.boardStatus.label}</span>
          </Card>
          <DownArrow />
        </li>
      </ol>
      <aside className="lp-dgm-trust">
        <p className="lp-dgm-trust-title">{c.trust.title}</p>
        <p className="lp-dgm-trust-text">{c.trust.text}</p>
      </aside>
      <Loop label={c.loop} back={c.loopBack} />
    </Shell>
  );
}

/** The home page's compact privacy summary in the diagram style: local details and synced job data. */
export function PrivacySummary({ locale, theme = 'dark' }: { locale: WaitlistLocale; theme?: DiagramTheme }) {
  const local = COPY[locale].diagrams.data;
  const sync = COPY[locale].privacy.table;
  return (
    <figure className="lp-dgm lp-dgm--privacy" data-diagram="privacy" data-theme={theme} lang={locale}>
      <div className="lp-privacy-grid">
        <div className="lp-dgm-card">
          <Tile icon={ICON.lock} tone="accent" />
          <p className="lp-dgm-name">{local.localTitle}</p>
          <ul className="lp-dgm-local-items">
            {local.localItems.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
        <div className="lp-dgm-card">
          <Tile icon={ICON.server} />
          <p className="lp-dgm-name">{sync.synced}</p>
          <ul className="lp-dgm-local-items">
            {sync.syncedItems.slice(0, 3).map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      </div>
      <figcaption className="lp-sr">{COPY[locale].homeCopy.privacyFigure}</figcaption>
    </figure>
  );
}

/** Diagram 3: where data lives, from the local-first extension to the server and the web app. */
export function DataDiagram({ locale, theme = 'dark' }: { locale: WaitlistLocale; theme?: DiagramTheme }) {
  const c = COPY[locale].diagrams.data;
  const [extension, server, web] = c.steps as [DiagramStep, DiagramStep, DiagramStep];
  const gmail = c.side.gmail;
  const model = c.side.model;
  return (
    <figure className="lp-dgm lp-dgm--data" data-diagram="data" data-theme={theme} lang={locale}>
      <div className="lp-dgm-head">
        <h3 className="lp-dgm-title">{c.title}</h3>
        <p className="lp-dgm-sub">{c.subtitle}</p>
      </div>
      <div className="lp-dgm-stage">
        <svg className="lp-dgm-arrows" viewBox="0 0 1000 520" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <path className="lp-dgm-arrow" d="M 288 110 C 322 110 350 142 380 142" />
          <path className="lp-dgm-arrowhead" d="M 375 137 L 384 142 L 375 147" />
          <path className="lp-dgm-arrow" d="M 384 156 C 350 156 322 182 292 182" />
          <path className="lp-dgm-arrowhead" d="M 297 177 L 288 182 L 297 187" />
          <path className="lp-dgm-arrow" d="M 680 110 C 714 110 742 142 772 142" />
          <path className="lp-dgm-arrowhead" d="M 767 137 L 776 142 L 767 147" />
          <path className="lp-dgm-arrow" d="M 776 156 C 742 156 714 182 684 182" />
          <path className="lp-dgm-arrowhead" d="M 689 177 L 680 182 L 689 187" />
          <path className="lp-dgm-arrow lp-dgm-arrow--dashed" d="M 532 296 L 532 268" />
          <path className="lp-dgm-arrowhead" d="M 527 273 L 532 264 L 537 273" />
          <path className="lp-dgm-arrow lp-dgm-arrow--dashed" d="M 680 208 C 692 208 696 216 696 228 L 696 442 Q 696 457 684 457" />
          <path className="lp-dgm-arrowhead" d="M 689 452 L 680 457 L 689 462" />
        </svg>
        <Edge className="lp-dgm-edge--data-sync">{c.edges.sync}</Edge>
        <Edge className="lp-dgm-edge--data-list">{c.edges.list}</Edge>
        <Edge className="lp-dgm-edge--data-readonly">{c.edges.readOnly}</Edge>
        <Edge className="lp-dgm-edge--data-model">{c.edges.model}</Edge>
        <ol className="lp-dgm-steps">
          <li className="lp-dgm-step" data-step="1">
            <Card step={extension} icon={ICON.extension} tag={c.tags.extension}>
              <div className="lp-dgm-local">
                <p className="lp-dgm-local-title">
                  <span className="lp-dgm-local-icon" aria-hidden="true"><TileIcon d={ICON.lock} /></span>
                  {c.localTitle}
                </p>
                <ul className="lp-dgm-local-items">
                  {c.localItems.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            </Card>
            <DownArrow />
          </li>
          <li className="lp-dgm-step" data-step="2">
            <Card step={server} icon={ICON.server} tag={c.tags.server}>
              <ul className="lp-dgm-tags">
                {c.serverTags.map((tag) => <li key={tag}>{tag}</li>)}
              </ul>
            </Card>
            <DownArrow />
          </li>
          <li className="lp-dgm-step" data-step="3">
            <Card step={web} icon={ICON.window}>
              <ul className="lp-dgm-tags">
                {c.webItems.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </Card>
            <DownArrow />
          </li>
        </ol>
        <aside className="lp-dgm-side" aria-label={c.sideLabel}>
          <p className="lp-dgm-side-label">{c.sideLabel}</p>
          <div className="lp-dgm-side-card">
            <Tile icon={ICON.mail} />
            <div className="lp-dgm-side-body">
              <p className="lp-dgm-name">{gmail.name} <span className="lp-dgm-tag">{gmail.tag}</span></p>
              <p className="lp-dgm-text">{gmail.text}</p>
            </div>
          </div>
          <div className="lp-dgm-side-card lp-dgm-side-card--dashed">
            <Tile icon={ICON.model} />
            <div className="lp-dgm-side-body">
              <p className="lp-dgm-name">{model.name} <span className="lp-dgm-tag">{model.tag}</span></p>
              <p className="lp-dgm-text">{model.text}</p>
            </div>
          </div>
        </aside>
      </div>
      <figcaption className="lp-sr">{c.caption}</figcaption>
    </figure>
  );
}
