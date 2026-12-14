'use client';

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import styles from '@/app/(app)/(shell)/analytics/analytics.module.css';

export interface ChartWeek {
  week: string;
  /** Axis label, the week's Monday. */
  label: string;
  /** The days counted, as "7 Dec – 13 Dec 2026". */
  days: string;
  count: number;
  heard: number;
  interviewing: number;
}

const HEIGHT = 208;
const LEFT = 30;
const RIGHT = 4;
const TOP = 10;
const BOTTOM = 24;
const PLOT = HEIGHT - TOP - BOTTOM;
const BASE = TOP + PLOT;

/** Whole-number ticks from zero to a clean number at or above the tallest bar. */
function ticks(max: number): number[] {
  const rough = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= rough) ?? 10 * magnitude;
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}

/** A bar segment, square at its foot, rounded at the top only when nothing sits on it. */
function segment(x: number, y: number, width: number, height: number, rounded: boolean): string {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}Z`;
}

const describe = (week: ChartWeek) =>
  `${week.days}: ${week.count} sent, ${week.heard} heard back, ${week.interviewing} interviewed`;

/**
 * Applications per week, each bar split by how far that week's applications got. One tab stop:
 * the arrow keys move between weeks. The same numbers are in the table under the chart.
 */
export function WeeklyChart({ weeks, average, label }: { weeks: ChartWeek[]; average: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [tabStop, setTabStop] = useState(weeks.length - 1);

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
  const top = scale[scale.length - 1];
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

  const move = (event: KeyboardEvent<SVGGElement>, index: number) => {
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
    (event.currentTarget.parentElement?.querySelector(`[data-index="${next}"]`) as SVGGElement | null)?.focus();
  };

  return (
    <div className={styles.plot} ref={box}>
      <svg
        width="100%"
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="group"
        aria-label={`${label}. Use the left and right arrow keys to move between weeks.`}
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
              <g
                key={week.week}
                className={styles.column}
                data-index={index}
                data-active={active === index || undefined}
                role="img"
                aria-label={describe(week)}
                tabIndex={index === tabStop ? 0 : -1}
                onFocus={() => { setFocused(index); setTabStop(index); }}
                onBlur={hide}
                onKeyDown={(event) => move(event, index)}
              >
                <rect className={styles.hit} x={LEFT + band * index} y={TOP} width={band} height={PLOT} />
                {parts.map((part, order) => {
                  const foot = y(below);
                  below += part.value;
                  // A 2px surface gap separates this segment from the one under it.
                  const height = Math.max(1, foot - y(below) - (order ? 2 : 0));
                  return (
                    <path
                      key={part.key}
                      data-part={part.key}
                      d={segment(centre(index) - bar / 2, y(below), bar, height, order === parts.length - 1)}
                    />
                  );
                })}
              </g>
            );
          })}
        </g>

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
