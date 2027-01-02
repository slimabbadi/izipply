'use client';

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import styles from '@/app/(app)/(shell)/analytics/analytics.module.css';
import { areaPath, donutArcs, linePath, ticks } from '@/lib/analytics-chart';
import { percent } from '@/lib/analytics-format';
import {
  WEEKLY_CHART_TYPES, WEEKLY_CHART_TYPE_LABEL, OUTCOME_VIEWS, OUTCOME_VIEW_LABEL,
} from '@/lib/analytics-view';
import type { OutcomeView, WeeklyChartType } from '@/lib/analytics-view';
import { useOutcomeView, useWeeklyChartType } from '@/components/use-analytics-view';

export interface ChartWeek {
  week: string;
  /** Axis label, the week's Monday. */
  label: string;
  /** The days counted, as "7 Dec – 13 Dec 2026". */
  days: string;
  count: number;
  heard: number;
  interviewing: number;
  /** Opens the jobs counted in this week inside the chosen range. */
  href?: string;
}

export interface OutcomeDatum {
  key: string;
  label: string;
  tone: string;
  count: number;
}

const HEIGHT = 208;
const LEFT = 30;
const RIGHT = 4;
const TOP = 10;
const BOTTOM = 24;
const PLOT = HEIGHT - TOP - BOTTOM;
const BASE = TOP + PLOT;

/** A bar segment, square at its foot, rounded at the top only when nothing sits on it. */
function segment(x: number, y: number, width: number, height: number, rounded: boolean): string {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}Z`;
}

const describe = (week: ChartWeek) =>
  `${week.days}: ${week.count} sent, ${week.heard} heard back, ${week.interviewing} interviewed`;

type ChartKind = Exclude<WeeklyChartType, 'table'>;

interface Series {
  key: 'sent' | 'heard' | 'interviewing';
  label: string;
  value: (week: ChartWeek) => number;
  shape: 'circle' | 'square' | 'diamond';
  line: string;
  area: string;
  marker: string;
  legend: string;
}

const SERIES: Series[] = [
  {
    key: 'sent', label: 'Sent', value: (week) => week.count, shape: 'circle',
    line: styles.lineSent, area: styles.areaSent, marker: styles.markerSent, legend: styles.keySent,
  },
  {
    key: 'heard', label: 'Heard back', value: (week) => week.heard, shape: 'square',
    line: styles.lineHeard, area: styles.areaHeard, marker: styles.markerHeard, legend: styles.keyHeard,
  },
  {
    key: 'interviewing', label: 'Interviewed', value: (week) => week.interviewing, shape: 'diamond',
    line: styles.lineInterviewed, area: styles.areaInterviewed, marker: styles.markerInterviewed, legend: styles.keyInterviewed,
  },
];

function Mark({ shape, x, y, r, className }: {
  shape: Series['shape'];
  x: number;
  y: number;
  r: number;
  className: string;
}) {
  if (shape === 'circle') return <circle className={className} cx={x} cy={y} r={r} />;
  if (shape === 'square') return <rect className={className} x={x - r} y={y - r} width={r * 2} height={r * 2} />;
  const reach = r + 0.6;
  return <path className={className} d={`M${x} ${y - reach}L${x + reach} ${y}L${x} ${y + reach}L${x - reach} ${y}Z`} />;
}

/** How the weekly chart is drawn, in that chart's own heading. */
export function ChartTypePicker() {
  const { type, setType } = useWeeklyChartType();
  return (
    <div className={`segmented ${styles.typeSwitch}`} role="group" aria-label="Chart type">
      {WEEKLY_CHART_TYPES.map((value) => (
        <button key={value} type="button" aria-pressed={type === value} onClick={() => setType(value)}>
          {WEEKLY_CHART_TYPE_LABEL[value]}
        </button>
      ))}
    </div>
  );
}

function ChartLegend({ kind, average }: { kind: ChartKind; average: number }) {
  return (
    <ul className={styles.legend} aria-label="Chart key">
      {kind === 'bars' ? (
        <>
          <li><span className={`${styles.key} s-interviewing`} />Interviewed</li>
          <li><span className={`${styles.key} ${styles.neutral}`} />Heard back, no interview</li>
          <li><span className={`${styles.key} ${styles.hollow}`} />No reply yet</li>
        </>
      ) : (
        SERIES.map((series) => (
          <li key={series.key}><span className={`${styles.lineKey} ${series.legend}`} />{series.label}</li>
        ))
      )}
      {average > 0 && <li><span className={styles.averageKey} />Average sent a week</li>}
    </ul>
  );
}

function WeeklyNumbers({ weeks, label }: { weeks: ChartWeek[]; label: string }) {
  return (
    <table>
      <caption className={styles.srOnly}>{label}</caption>
      <thead>
        <tr>
          <th scope="col">Week</th>
          <th scope="col">Sent</th>
          <th scope="col">Heard back</th>
          <th scope="col">Interviewed</th>
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week.week} data-week={week.week}>
            <th scope="row">
              {week.href ? <a href={week.href}>{week.label}</a> : week.label}
            </th>
            <td>{week.count}</td>
            <td>{week.heard}</td>
            <td>{week.interviewing}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Weekly activity: the chosen chart or its numbers, with the key describing what is drawn. */
export function WeeklyActivity({ weeks, average, label }: { weeks: ChartWeek[]; average: number; label: string }) {
  const { type } = useWeeklyChartType();
  if (type === 'table') {
    return (
      <div className={styles.numbers} >
        <WeeklyNumbers weeks={weeks} label={label} />
      </div>
    );
  }
  return (
    <>
      <ChartLegend kind={type} average={average} />
      <WeeklyChart weeks={weeks} average={average} label={label} type={type} />
    </>
  );
}

/**
 * Applications per week: stacked bars, straight lines or overlaid areas for Sent, Heard back and
 * Interviewed. One tab stop: the arrow keys move between weeks. Table shows the same numbers.
 */
export function WeeklyChart({ weeks, average, label, type = 'bars' }: {
  weeks: ChartWeek[];
  average: number;
  label: string;
  type?: ChartKind;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [tabStop, setTabStop] = useState(Math.max(0, weeks.length - 1));

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = ticks(Math.max(...weeks.map((week) => week.count)));
  const top = scale[scale.length - 1]!;
  const y = (value: number) => BASE - (value / top) * PLOT;
  const band = (width - LEFT - RIGHT) / weeks.length;
  const bar = Math.max(2, Math.min(24, band * 0.66));
  const centre = (index: number) => LEFT + band * (index + 0.5);
  // A label needs about 7px a character; show every nth one so they never touch.
  const slot = Math.max(...weeks.map((week) => week.label.length)) * 7 + 12;
  const every = Math.max(1, Math.ceil(slot / band));

  const active = hovered ?? focused;
  const shown = active === null ? undefined : weeks[active];
  const hide = () => {
    setHovered(null);
    setFocused(null);
  };

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const index = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - LEFT) / band);
    setHovered(index >= 0 && index < weeks.length ? index : null);
  };

  const move = (event: KeyboardEvent<HTMLAnchorElement>, index: number) => {
    if (event.key === 'Escape') return hide();
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: weeks.length - 1,
    }[event.key];
    if (next === undefined || next < 0 || next >= weeks.length) return;
    event.preventDefault();
    setHovered(null);
    (event.currentTarget.parentElement?.querySelector(`[data-index="${next}"]`) as SVGElement | null)?.focus();
  };

  const points = SERIES.map((series) => ({
    ...series,
    points: weeks.map((week, index) => ({ x: centre(index), y: y(series.value(week)) })),
  }));
  const showMarkers = band >= 10;
  const marker = weeks.length === 1 ? 5 : Math.min(3.4, Math.max(2, band * 0.14));
  const activePoints = active === null || active >= weeks.length ? [] : SERIES.map((series) => ({
    ...series,
    x: centre(active),
    y: y(series.value(weeks[active]!)),
  }));

  return (
    <div className={styles.plot} ref={box}>
      <svg
        width="100%"
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="group"
        aria-label={`${label}. Use the left and right arrow keys to move between weeks.`}
        data-chart={type}
        onPointerMove={point}
        onPointerDown={point}
        // A touch "leaves" as soon as the finger lifts; its tooltip stays until focus moves on.
        onPointerLeave={(event) => { if (event.pointerType === 'mouse') setHovered(null); }}
      >
        <g aria-hidden="true">
          {scale.map((tick) => (
            <g key={tick}>
              <line className={styles.gridline} x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} />
              <text className={styles.tick} x={LEFT - 8} y={y(tick) + 4} textAnchor="end">{tick}</text>
            </g>
          ))}
          {weeks.map((week, index) => {
            if (index % every) return null;
            const clipped = centre(index) + slot / 2 > width;
            return (
              <text
                key={week.week}
                className={styles.tick}
                x={clipped ? width : centre(index)}
                y={HEIGHT - 6}
                textAnchor={clipped ? 'end' : 'middle'}
              >
                {week.label}
              </text>
            );
          })}
        </g>

        {type !== 'bars' && points.length > 0 && (
          <g aria-hidden="true">
            {type === 'area' && points.map((series) => (
              <path
                key={series.key}
                className={`${styles.area} ${series.area}`}
                data-area={series.key}
                d={areaPath(series.points, BASE, Math.min(20, band * 0.25))}
              />
            ))}
            {weeks.length > 1 && points.map((series) => (
              <path
                key={series.key}
                className={`${styles.line} ${series.line}`}
                data-series={series.key}
                d={linePath(series.points)}
              />
            ))}
            {showMarkers && points.map((series) => (
              <g key={series.key} data-points={series.key}>
                {series.points.map((projected, index) => (
                  <Mark
                    key={weeks[index]!.week}
                    shape={series.shape}
                    x={projected.x}
                    y={projected.y}
                    r={marker}
                    className={`${styles.marker} ${series.marker}`}
                  />
                ))}
              </g>
            ))}
          </g>
        )}

        <g>
          {weeks.map((week, index) => {
            // Bottom to top: interviewed, other replies, nothing yet.
            const parts = [
              { key: 'interviewing', value: week.interviewing },
              { key: 'heard', value: week.heard - week.interviewing },
              { key: 'quiet', value: week.count - week.heard },
            ].filter((part) => part.value > 0);
            let below = 0;
            return (
              <a
                key={week.week}
                className={styles.column}
                href={week.href}
                data-index={index}
                data-active={active === index || undefined}
                aria-label={describe(week)}
                tabIndex={index === tabStop ? 0 : -1}
                onFocus={() => { setFocused(index); setTabStop(index); }}
                onBlur={hide}
                onKeyDown={(event) => move(event, index)}
              >
                <rect className={styles.hit} x={LEFT + band * index} y={TOP} width={band} height={PLOT} />
                {type === 'bars' && parts.map((part, order) => {
                  const foot = y(below);
                  below += part.value;
                  // A 2px surface gap separates this segment from the one under it.
                  const height = Math.max(1, foot - y(below) - (order ? 2 : 0));
                  return (
                    <path
                      key={part.key}
                      data-part={part.key}
                      // An outline sits half outside its path, so the hollow part is drawn half a pixel in.
                      d={part.key === 'quiet'
                        ? segment(centre(index) - bar / 2 + 0.5, y(below) + 0.5, bar - 1, Math.max(1, height - 1), true)
                        : segment(centre(index) - bar / 2, y(below), bar, height, order === parts.length - 1)}
                    />
                  );
                })}
              </a>
            );
          })}
        </g>

        {active !== null && activePoints.length > 0 && (
          <g aria-hidden="true">
            {activePoints.map((series) => (
              <Mark
                key={series.key}
                shape={series.shape}
                x={series.x}
                y={series.y}
                r={(showMarkers ? marker : 3) + 0.6}
                className={`${styles.marker} ${series.marker}`}
              />
            ))}
          </g>
        )}

        {average > 0 && (
          <line aria-hidden="true" className={styles.average} x1={LEFT} x2={width - RIGHT} y1={y(average)} y2={y(average)} />
        )}
      </svg>

      {shown && active !== null && (
        <div
          className={styles.tooltip}
          aria-hidden="true"
          style={{ left: Math.min(Math.max(centre(active), 92), Math.max(92, width - 92)) }}
        >
          <span>{shown.days}</span>
          <strong>{shown.count} sent</strong>
          <span>{shown.heard} heard back, {shown.interviewing} interviewed</span>
        </div>
      )}
    </div>
  );
}

function OutcomeList({ outcomes, sent }: { outcomes: OutcomeDatum[]; sent: number }) {
  return (
    <ul className={styles.outcomes}>
      {outcomes.map((outcome) => (
        <li key={outcome.key} data-outcome={outcome.key}>
          <span className={`status ${outcome.tone}`}>{outcome.label}</span>
          <span className={styles.stepValue}>
            <strong>{outcome.count}</strong>
            <span>{percent(outcome.count, sent)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function OutcomeDonut({ outcomes, sent }: { outcomes: OutcomeDatum[]; sent: number }) {
  const arcs = donutArcs(outcomes.map((outcome) => ({ key: outcome.key, value: outcome.count })));
  const tones = new Map(outcomes.map((outcome) => [outcome.key, outcome.tone]));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className={styles.donut}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className={styles.donutTrack} cx="60" cy="60" r={radius} fill="none" strokeWidth="12" />
        <g transform="rotate(-90 60 60)">
          {arcs.map((arc) => {
            const dash = (arc.length / 100) * circumference;
            const start = (arc.start / 100) * circumference;
            return (
              <circle
                key={arc.key}
                className={`${styles.arc} ${tones.get(arc.key) ?? ''}`}
                data-arc={arc.key}
                data-full={arc.full || undefined}
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                strokeWidth="12"
                strokeDasharray={arc.full ? undefined : `${dash} ${circumference - dash}`}
                strokeDashoffset={arc.full ? undefined : (circumference - start) % circumference}
              />
            );
          })}
        </g>
      </svg>
      <span className={styles.donutCentre} role="img" aria-label={`${sent} sent`}>
        <strong>{sent}</strong>
        <span>sent</span>
      </span>
    </div>
  );
}

/** "Where they stand now": the existing outcomes as a bar or a donut, with its own small picker. */
export function OutcomeBreakdown({ outcomes, sent }: { outcomes: OutcomeDatum[]; sent: number }) {
  const { view, setView } = useOutcomeView();
  return (
    <div className={styles.block} data-view={view}>
      <div className={styles.blockHead}>
        <h3>Where they stand now</h3>
        <div className={`segmented ${styles.outcomeSwitch}`} role="group" aria-label="Outcome view">
          {OUTCOME_VIEWS.map((value: OutcomeView) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}>
              {OUTCOME_VIEW_LABEL[value]}
            </button>
          ))}
        </div>
      </div>
      {view === 'donut' ? (
        <div className={styles.outcomeChart}>
          <OutcomeDonut outcomes={outcomes} sent={sent} />
          <OutcomeList outcomes={outcomes} sent={sent} />
        </div>
      ) : (
        <>
          <div className={styles.segments} aria-hidden="true">
            {outcomes.filter((outcome) => outcome.count).map((outcome) => (
              <span key={outcome.key} className={outcome.tone} style={{ flexGrow: outcome.count }} />
            ))}
          </div>
          <OutcomeList outcomes={outcomes} sent={sent} />
        </>
      )}
    </div>
  );
}
