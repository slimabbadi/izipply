'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react';
import type { FormEvent } from 'react';
import { ArrowRightLeft, Bell, Check, ChevronRight, Flag, ListFilter, Mail, MessageSquare, Mic, Plus, Send, StickyNote, Undo2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { FormResult } from '@/lib/actions';
import {
  addActivityAction, addCalendarEntryAction, completeActivityAction, deleteActivityAction, deleteCalendarEntryAction,
  reopenActivityAction, saveActivityAction, saveCalendarEntryAction,
} from '@/lib/actions';
import {
  ALL_CALENDAR_FILTERS, CALENDAR_FILTERS, CALENDAR_VIEWS, CALENDAR_VIEW_LABEL, calendarHref, calendarRange, calendarRangeLabel, calendarUrgency,
  canShiftCalendarDate, compareCalendarItems, dayOfMonth, fullDayLabel, groupCalendarItems, isActivityType, monthGrid,
  monthYearLabel, shiftCalendarDate, shortDayLabel, weekDays, weekdayShort,
} from '@/lib/calendar-view';
import type { CalendarFilter, CalendarItem, CalendarJob, CalendarView } from '@/lib/calendar-view';
import { Button } from '@/components/ui/button';
import { InterviewInvite } from '@/components/interview-invite';
import styles from './calendar.module.css';

const MONTH_PILLS = 3;
const SAVE_FAILED = 'That didn’t save. Check your connection and try again.';
const DELETE_FAILED = 'That didn’t delete. Check your connection and try again.';

type DialogState =
  | { kind: 'detail'; key: string }
  | { kind: 'day'; day: string }
  | { kind: 'add'; day: string }
  | { kind: 'edit'; key: string };

type CalendarState = { view: CalendarView; date: string; filters: CalendarFilter[] };

const filterLabel = (type: CalendarFilter) => CALENDAR_FILTERS.find((filter) => filter.key === type)?.label ?? type;

const TYPE_ICON: Record<CalendarFilter, LucideIcon> = {
  applied: Send,
  status: ArrowRightLeft,
  interview: Mic,
  'follow-up': Bell,
  deadline: Flag,
  email: Mail,
  mine: StickyNote,
};

const STATUS_ICON: Partial<Record<NonNullable<CalendarItem['status']>, LucideIcon>> = {
  interviewing: MessageSquare,
  offer: Check,
  rejected: X,
  withdrawn: Undo2,
};

const itemIcon = (item: Pick<CalendarItem, 'type' | 'status'>): LucideIcon =>
  (item.type === 'status' && item.status && STATUS_ICON[item.status]) || TYPE_ICON[item.type];

const itemTypeLabel = (item: CalendarItem) => item.type === 'mine' ? 'My entry' : item.title;

/** The full name read by screen readers and shown in the pill's tooltip: type, company, role, time, done. */
function itemName(item: CalendarItem): string {
  const hasJob = !!(item.jobName || item.jobCompany || item.jobRole);
  const kind = item.suggested ? 'Suggested' : itemTypeLabel(item);
  if (hasJob) {
    return [
      kind,
      item.suggested ? item.title : null,
      item.jobCompany || item.jobRole || item.jobName,
      item.jobCompany && item.jobRole ? item.jobRole : null,
      item.time,
      item.done ? 'Done' : null,
    ].filter(Boolean).join(' · ');
  }
  return [kind, item.type === 'mine' || item.suggested ? item.title : null, item.time, item.done ? 'Done' : null]
    .filter(Boolean).join(' · ');
}

/** The company leads; the role is added only when the pill has room for it. */
function pillText(item: CalendarItem): { primary: string; secondary: string | null } {
  if (!(item.jobName || item.jobCompany || item.jobRole)) return { primary: item.title, secondary: null };
  return {
    primary: item.jobCompany || item.jobRole || item.jobName || 'Untitled job',
    secondary: item.jobCompany && item.jobRole ? item.jobRole : null,
  };
}

const FORM_TYPES = [
  { value: 'interview', label: 'Interview' },
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'deadline', label: 'Application deadline' },
  { value: 'mine', label: 'Other' },
] as const;
type FormType = (typeof FORM_TYPES)[number]['value'];

function toneClass(item: Pick<CalendarItem, 'status' | 'type'>) {
  return item.status ? `s-${item.status}` : '';
}

export function Calendar({
  today, view, date, filters: initialFilters, items, jobs,
}: {
  /** Today in the owner's calendar, as 2026-12-14. */
  today: string;
  view: CalendarView;
  date: string;
  filters: CalendarFilter[];
  items: CalendarItem[];
  jobs: CalendarJob[];
}) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(false);
  // The calendar switches to its compact layout when its own column is narrow, not when the window is:
  // the sidebar takes 248px, so the two disagree from 761px to about 1072px.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const width = node.getBoundingClientRect().width
        - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
      setPhone(width > 0 && width <= 760);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPhone(entry.contentRect.width <= 760);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // The view and date always come from the server with the entries, so the heading never names a month whose
  // entries aren't shown. Only the filters, which are applied here, change before the server answers.
  const [navigating, startNavigation] = useTransition();
  const [filters, showFilters] = useOptimistic(initialFilters);
  const latest = useRef<CalendarState>({ view, date, filters: initialFilters });
  const rangeKey = `${view}|${date}`;
  const lastRangeKey = useRef(rangeKey);
  const [dialogState, setDialogState] = useState<DialogState | null>(null);
  const dialogRange = useRef(rangeKey);
  const dialog = dialogState && (dialogState.kind === 'add' || dialogRange.current === rangeKey) ? dialogState : null;
  const [selectedDay, setSelectedDay] = useState(today);
  const opener = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  // Fast clicks build on the last requested state. Once nothing is in flight, whether the navigation landed, failed
  // or was replaced by Back or Forward, what the server sent is the truth again.
  useEffect(() => {
    if (!navigating) latest.current = { view, date, filters: initialFilters };
  }, [navigating, view, date, initialFilters]);

  // A range change closes a dialog about an item or day that may be gone. A new entry depends on neither, so what
  // the owner is typing stays.
  useEffect(() => {
    if (lastRangeKey.current === rangeKey) return;
    lastRangeKey.current = rangeKey;
    setDialogState((current) => (current?.kind === 'add' ? current : null));
  }, [rangeKey]);

  // The chosen phone day follows the month it belongs to; a day outside the grid falls back to today or the anchor.
  const grid = monthGrid(date);
  const fallbackSelected = grid.includes(today) ? today : date;
  const activeDay = grid.includes(selectedDay) ? selectedDay : fallbackSelected;
  useEffect(() => {
    const days = monthGrid(date);
    setSelectedDay(days.includes(today) ? today : date);
  }, [date, today]);

  const restoreFocus = useRef(false);
  useEffect(() => {
    if (dialog) {
      restoreFocus.current = true;
      return;
    }
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    const target = opener.current?.isConnected ? opener.current : addButton.current;
    opener.current = null;
    target?.focus();
  }, [dialog]);

  const open = (next: DialogState, trigger?: HTMLElement | null) => {
    if (!dialogState) {
      const active = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      opener.current = active && active !== document.body ? active : null;
      dialogRange.current = rangeKey;
    }
    setDialogState(next);
  };
  const close = () => setDialogState(null);

  const navigate = (patch: Partial<CalendarState> | ((current: CalendarState) => Partial<CalendarState>)) => {
    const base = latest.current;
    const next = { ...base, ...(typeof patch === 'function' ? patch(base) : patch) };
    latest.current = next;
    startNavigation(() => {
      showFilters(next.filters);
      router.push(calendarHref(next, today), { scroll: false });
    });
  };

  const toggleFilter = (key: CalendarFilter) => {
    navigate((current) => {
      const next = ALL_CALENDAR_FILTERS.filter((filter) => (
        filter === key ? !current.filters.includes(key) : current.filters.includes(filter)
      ));
      return { filters: [...next] };
    });
  };

  const visible = items.filter((item) => filters.includes(item.type));
  const byDay = Map.groupBy(visible, (item) => item.day);
  const dayItems = (day: string) => (byDay.get(day) ?? []).slice().sort(compareCalendarItems);
  /** A month cell shows only a few, so what is still ahead goes first and is never the part behind "+2 more". */
  const cellItems = (day: string) => dayItems(day)
    .sort((a, b) => Number(calendarUrgency(b, today) === 'ahead') - Number(calendarUrgency(a, today) === 'ahead'));
  const selectedItems = dayItems(activeDay);
  const days = groupCalendarItems(visible);
  // The list opens on what comes next; the days before today follow under their own heading.
  const upcoming = days.filter(({ day }) => day >= today);
  const earlier = days.filter(({ day }) => day < today);

  const findDayTrigger = (day: string): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[data-day="${day}"] button`);

  /** Clicking a day in month/week: on a phone pick it, otherwise add on an empty day or open its list. */
  const activateDay = (day: string, trigger?: HTMLElement | null) => {
    const list = dayItems(day);
    if (phone && view === 'month') {
      setSelectedDay(day);
      return;
    }
    if (list.length === 0) open({ kind: 'add', day }, trigger ?? findDayTrigger(day));
    else open({ kind: 'day', day }, trigger ?? findDayTrigger(day));
  };

  const listDay = ({ day, items: list }: (typeof days)[number]) => (
    <section key={day} className={styles.listGroup} aria-labelledby={`calendar-list-${day}`}>
      <div className={styles.listHead}>
        <h2 id={`calendar-list-${day}`} className={styles.listDate}>{fullDayLabel(day)}</h2>
        <button
          type="button"
          className={styles.addDay}
          aria-label={`Add an entry on ${shortDayLabel(day)}`}
          onClick={(event) => open({ kind: 'add', day }, event.currentTarget)}
        >
          <Plus className="icon" size={12} aria-hidden />
        </button>
      </div>
      <ul className={`list ${styles.listBox}`}>
        {list.map((item) => (
          <li key={item.key}>
            <EventRow item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
          </li>
        ))}
      </ul>
    </section>
  );

  const isToday = (day: string) => day === today;
  const title = monthYearLabel(date);
  const rangeText = calendarRangeLabel(calendarRange(view, date));
  const detailItem = dialog?.kind === 'detail' || dialog?.kind === 'edit'
    ? items.find((item) => item.key === dialog.key)
    : undefined;

  return (
    <>
      <header className={`topbar page-head ${styles.header}`}>
        <div className={styles.headTitle}>
          <h1 className="crumb">{title}</h1>
          <p className="page-meta">{rangeText}</p>
        </div>
        <div className={styles.headActions}>
          <div className={styles.navGroup} role="group" aria-label="Move through the calendar">
            <Button
              className={`${styles.iconButton} ${styles.prev}`}
              aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
              disabled={!canShiftCalendarDate(date, view, -1)}
              onClick={() => navigate((current) => ({ date: shiftCalendarDate(current.date, current.view, -1) }))}
            >
              <span className={styles.prevIcon}><ChevronRight className="icon" size={16} aria-hidden /></span>
            </Button>
            <Button onClick={() => navigate({ date: today })}>Today</Button>
            <Button
              className={styles.iconButton}
              aria-label={view === 'week' ? 'Next week' : 'Next month'}
              disabled={!canShiftCalendarDate(date, view, 1)}
              onClick={() => navigate((current) => ({ date: shiftCalendarDate(current.date, current.view, 1) }))}
            >
              <ChevronRight className="icon" size={16} aria-hidden />
            </Button>
          </div>
          <div className={`segmented ${styles.viewSwitch}`} role="group" aria-label="View">
            {CALENDAR_VIEWS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                onClick={() => navigate({ view: option })}
              >
                {CALENDAR_VIEW_LABEL[option]}
              </button>
            ))}
          </div>
          <FilterMenu filters={filters} onToggle={toggleFilter} onAll={() => navigate({ filters: [...ALL_CALENDAR_FILTERS] })} />
          <Button
            ref={addButton}
            variant="primary"
            className={styles.addButton}
            onClick={(event) => open({ kind: 'add', day: date }, event.currentTarget)}
          >
            <Plus className="icon" size={16} aria-hidden /><span>Add entry</span>
          </Button>
        </div>
      </header>

      <div ref={root} className={`content ${styles.page}`} aria-busy={navigating || undefined}>
      {/* Announces the month or week after prev/next, Today or a view switch. */}
      <p className="sr-only" role="status" aria-live="polite">{`${title}, ${rangeText}`}</p>


      {view === 'month' && (
        <>
          <div className={styles.month} role="grid" aria-label={`${title} calendar`}>
            <div className={styles.weekdays} role="row">
              {weekDays(date).map((day) => (
                <div key={day} className={styles.weekday} role="columnheader">{weekdayShort(day)}</div>
              ))}
            </div>
            {Array.from({ length: grid.length / 7 }, (_, weekIndex) => (
              <div key={weekIndex} className={styles.weekRow} role="row">
                {grid.slice(weekIndex * 7, weekIndex * 7 + 7).map((day) => {
                  const list = cellItems(day);
                  const outside = day.slice(0, 7) !== date.slice(0, 7);
                  const shown = list.slice(0, MONTH_PILLS);
                  return (
                    <div
                      key={day}
                      className={styles.day}
                      role="gridcell"
                      aria-label={fullDayLabel(day)}
                      data-day={day}
                      data-outside={outside || undefined}
                      data-today={isToday(day) || undefined}
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest('button, a')) return;
                        activateDay(day);
                      }}
                    >
                      <div className={styles.dayHead}>
                        <button
                          type="button"
                          className={styles.dayButton}
                          aria-label={fullDayLabel(day)}
                          aria-pressed={phone ? activeDay === day : undefined}
                          onClick={(event) => activateDay(day, event.currentTarget)}
                        >
                          <span className={styles.dayNumber}>{dayOfMonth(day)}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.addDay}
                          aria-label={`Add an entry on ${shortDayLabel(day)}`}
                          onClick={(event) => open({ kind: 'add', day }, event.currentTarget)}
                        >
                          <Plus className="icon" size={12} aria-hidden />
                        </button>
                      </div>
                      <div className={styles.dots} aria-hidden="true">
                        {list.slice(0, 3).map((item) => (
                          <span key={item.key} className={`${styles.dot} ${toneClass(item)}`} data-type={item.type} data-urgency={calendarUrgency(item, today)} data-suggested={item.suggested || undefined} />
                        ))}
                        {list.length > 3 && <span className={styles.dotMore}>+{list.length - 3}</span>}
                      </div>
                      <div className={styles.dayEntries}>
                        {shown.map((item) => (
                          <EventPill key={item.key} item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
                        ))}
                        {list.length > MONTH_PILLS && (
                          <button
                            type="button"
                            className={styles.more}
                            onClick={(event) => open({ kind: 'day', day }, event.currentTarget)}
                          >
                            +{list.length - MONTH_PILLS} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <section className={styles.phoneDay} aria-labelledby="phone-day-title">
            <div className={styles.phoneDayHead}>
              <h2 id="phone-day-title" className={styles.phoneDayTitle}>{fullDayLabel(activeDay)}</h2>
              <Button
               
                aria-label={`Add an entry on ${shortDayLabel(activeDay)}`}
                onClick={(event) => open({ kind: 'add', day: activeDay }, event.currentTarget)}
              >
                <Plus className="icon" size={16} aria-hidden />Add entry
              </Button>
            </div>
            {selectedItems.length === 0 ? (
              <p className="hint">Nothing on this day yet.</p>
            ) : (
              <ul className={styles.rows}>
                {selectedItems.map((item) => (
                  <li key={item.key}>
                    <EventRow item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {view === 'week' && (
        <div className={styles.week}>
          {weekDays(date).map((day) => {
            const list = dayItems(day);
            const allDay = list.filter((item) => item.time === null);
            const timed = list.filter((item) => item.time !== null);
            return (
              <div
                key={day}
                className={styles.weekDay}
                data-day={day}
                data-today={isToday(day) || undefined}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, a')) return;
                  if (list.length === 0) open({ kind: 'add', day });
                }}
              >
                <div className={styles.weekHead}>
                  <button
                    type="button"
                    className={styles.weekDate}
                    aria-label={fullDayLabel(day)}
                    onClick={(event) => activateDay(day, event.currentTarget)}
                  >
                    <span>{weekdayShort(day)}</span>
                    <strong>{dayOfMonth(day)}</strong>
                  </button>
                  <button
                    type="button"
                    className={styles.addDay}
                    aria-label={`Add an entry on ${shortDayLabel(day)}`}
                    onClick={(event) => open({ kind: 'add', day }, event.currentTarget)}
                  >
                    <Plus className="icon" size={12} aria-hidden />
                  </button>
                </div>
                <div className={styles.weekBody}>
                  {allDay.length > 0 && (
                    <div className={styles.weekGroup}>
                      <p className={styles.groupLabel}>All day</p>
                      {allDay.map((item) => (
                        <EventPill key={item.key} item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
                      ))}
                    </div>
                  )}
                  {timed.length > 0 && (
                    <div className={styles.weekGroup}>
                      {allDay.length > 0 && <p className={styles.groupLabel}>Timed</p>}
                      {timed.map((item) => (
                        <EventPill key={item.key} item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
                      ))}
                    </div>
                  )}
                  {list.length === 0 && <p className={styles.weekEmpty}>Nothing scheduled</p>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view === 'list' && (
        <>
          {days.length === 0 && (
            <section className={`empty ${styles.listEmpty}`}>
              {items.length > 0
                ? <p>Everything this month is hidden by your filter.</p>
                : <p>Nothing on your calendar this month. Use Add entry to put something on it.</p>}
            </section>
          )}
          {upcoming.length > 0 && <div className={styles.list}>{upcoming.map(listDay)}</div>}
          {upcoming.length > 0 && earlier.length > 0 && <h2 className={styles.earlier}>Earlier this month</h2>}
          {earlier.length > 0 && <div className={styles.list}>{earlier.map(listDay)}</div>}
        </>
      )}

      {dialog?.kind === 'detail' && (
        <Modal onClose={close} labelledBy="calendar-detail-title">
          {detailItem ? (
            <DetailBody
              item={detailItem}
              onClose={close}
              onEdit={() => open({ kind: 'edit', key: detailItem.key })}
            />
          ) : (
            <>
              <div className={styles.dialogHead}>
                <h2 id="calendar-detail-title" className={styles.dialogTitle}>Entry not found</h2>
                <CloseButton onClick={close} />
              </div>
              <p className="hint">This entry is no longer on your calendar.</p>
            </>
          )}
        </Modal>
      )}

      {dialog?.kind === 'day' && (
        <Modal onClose={close} labelledBy="calendar-day-title">
          <div className={styles.dialogHead}>
            <h2 id="calendar-day-title" className={styles.dialogTitle}>{fullDayLabel(dialog.day)}</h2>
            <CloseButton onClick={close} />
          </div>
          {dayItems(dialog.day).length === 0 ? (
            <p className="hint">Nothing on this day yet.</p>
          ) : (
            <ul className={styles.rows}>
              {dayItems(dialog.day).map((item) => (
                <li key={item.key}>
                  <EventRow item={item} today={today} onOpen={(trigger) => open({ kind: 'detail', key: item.key }, trigger)} />
                </li>
              ))}
            </ul>
          )}
          <div className={styles.dialogFoot}>
            <Button
              variant="primary"
              onClick={(event) => open({ kind: 'add', day: dialog.day }, event.currentTarget)}
            >
              <Plus className="icon" size={16} aria-hidden />Add entry
            </Button>
          </div>
        </Modal>
      )}

      {dialog?.kind === 'add' && (
        <Modal onClose={close} labelledBy="calendar-form-title">
          <EntryDialog
            key={`add-${dialog.day}`}
            titleId="calendar-form-title"
            initialDay={dialog.day}
            jobs={jobs}
            onClose={close}
            onSaved={close}
          />
        </Modal>
      )}

      {dialog?.kind === 'edit' && (
        <Modal onClose={close} labelledBy="calendar-form-title">
          {detailItem ? (
            <EntryDialog
              key={`edit-${detailItem.key}`}
              titleId="calendar-form-title"
              initialDay={detailItem.day}
              item={detailItem}
              jobs={jobs}
              onClose={close}
              onSaved={close}
            />
          ) : (
            <>
              <div className={styles.dialogHead}>
                <h2 id="calendar-form-title" className={styles.dialogTitle}>Entry not found</h2>
                <CloseButton onClick={close} />
              </div>
              <p className="hint">This entry is no longer on your calendar.</p>
            </>
          )}
        </Modal>
      )}
      </div>
    </>
  );
}

function Modal({ labelledBy, onClose, children }: {
  labelledBy: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!element.open) element.showModal();
    return () => {
      if (element.open) element.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.dialogBody}>{children}</div>
    </dialog>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="quiet" aria-label="Close" onClick={onClick}>
      <span aria-hidden="true">×</span>
    </Button>
  );
}

/**
 * Which kinds of entry the calendar shows, as one button with checkboxes. Closed, it says when something is hidden, so
 * a filtered month is never taken for an empty one. The icons double as the legend.
 */
function FilterMenu({ filters, onToggle, onAll }: { filters: CalendarFilter[]; onToggle: (key: CalendarFilter) => void; onAll: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const hidden = ALL_CALENDAR_FILTERS.length - filters.length;
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className={styles.filter}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <Button ref={trigger} aria-expanded={open} aria-controls={open ? panel : undefined} aria-label={hidden ? `Filter, ${hidden} of ${ALL_CALENDAR_FILTERS.length} hidden` : 'Filter'}
        data-hidden={hidden || undefined} className={styles.filterButton} onClick={() => setOpen(!open)}>
        <ListFilter className="icon" size={16} aria-hidden />
        <span>{hidden ? `${hidden} hidden` : 'Filter'}</span>
      </Button>
      {open && (
        <div id={panel} className={styles.filterMenu} role="group" aria-label="Show on the calendar">
          {CALENDAR_FILTERS.map(({ key, label }) => {
            const Glyph = TYPE_ICON[key];
            return (
              <label key={key} data-type={key}>
                <input type="checkbox" checked={filters.includes(key)} onChange={() => onToggle(key)} />
                <span className={styles.filterIcon} aria-hidden="true"><Glyph className="icon" size={14} aria-hidden /></span>
                {label}
              </label>
            );
          })}
          <Button variant="quiet" className="h-8 justify-start px-2" disabled={!hidden} onClick={onAll}>Show all</Button>
        </div>
      )}
    </div>
  );
}

function EventPill({ item, today, onOpen }: { item: CalendarItem; today: string; onOpen: (trigger: HTMLElement) => void }) {
  const urgency = calendarUrgency(item, today);
  const name = itemName(item);
  const { primary, secondary } = pillText(item);
  const Glyph = itemIcon(item);
  return (
    <button
      type="button"
      className={`${styles.pill} ${toneClass(item)}`}
      data-type={item.type}
      data-urgency={urgency}
      data-done={item.done || undefined}
      data-suggested={item.suggested || undefined}
      aria-label={name}
      title={name}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(event.currentTarget);
      }}
    >
      <span className={styles.pillIcon} aria-hidden="true"><Glyph className="icon" size={12} aria-hidden /></span>
      <span className={styles.pillText}>
        <span className={styles.pillPrimary}>{primary}</span>
        {/* An entry that is still ahead says when and what on its own line, which leaves the name the full width. */}
        {urgency === 'ahead' ? (
          <span className={styles.pillWhen}>
            {item.time && <span>{item.time} </span>}{item.type === 'deadline' ? 'Deadline' : 'Interview'}
            {item.suggested && <span aria-hidden="true">?</span>}
          </span>
        ) : secondary && <span className={styles.pillSecondary}>{secondary}</span>}
      </span>
      {item.time && urgency !== 'ahead' && <span className={styles.pillTime}>{item.time}</span>}
    </button>
  );
}

function EventRow({ item, today, onOpen }: { item: CalendarItem; today: string; onOpen: (trigger: HTMLElement) => void }) {
  const label = item.suggested ? `Suggested · ${item.title}` : item.done ? `Done · ${item.title}` : item.title;
  const Glyph = itemIcon(item);
  return (
    <button
      type="button"
      className={`${styles.row} ${toneClass(item)}`}
      data-type={item.type}
      data-urgency={calendarUrgency(item, today)}
      data-done={item.done || undefined}
      data-suggested={item.suggested || undefined}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className={styles.rowTime}>{item.time ?? 'All day'}</span>
      <span className={styles.rowMain}>
        <strong>{label}</strong>
        {item.jobName && <span>{item.jobName}</span>}
      </span>
      <span className={styles.rowType} data-type={item.type}>
        <span className={styles.rowTypeIcon} aria-hidden="true"><Glyph className="icon" size={12} aria-hidden /></span>
        {filterLabel(item.type)}
      </span>
    </button>
  );
}

function DetailBody({ item, onClose, onEdit }: { item: CalendarItem; onClose: () => void; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const acting = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const hadConfirm = useRef(false);
  const derived = item.source === 'derived';
  const invitation = item.source === 'invitation' && item.invitation ? item.invitation : null;

  useEffect(() => {
    if (confirming) {
      hadConfirm.current = true;
      cancelRef.current?.focus();
    } else if (hadConfirm.current) {
      hadConfirm.current = false;
      deleteRef.current?.focus();
    }
  }, [confirming]);

  const toggleDone = () => {
    if (!item.activityId || acting.current) return;
    acting.current = true;
    start(async () => {
      setError('');
      try {
        const changed = item.done ? await reopenActivityAction(item.activityId!) : await completeActivityAction(item.activityId!);
        if (!changed) setError('This scheduled item is no longer on your list.');
      } catch {
        setError(SAVE_FAILED);
      } finally {
        acting.current = false;
      }
    });
  };

  const remove = () => {
    if (acting.current) return;
    acting.current = true;
    start(async () => {
      setError('');
      try {
        const deleted = item.source === 'activity' && item.activityId
          ? await deleteActivityAction(item.activityId)
          : item.entryId ? await deleteCalendarEntryAction(item.entryId) : false;
        if (deleted) onClose();
        else setError('That entry is no longer on your calendar.');
      } catch {
        setError(DELETE_FAILED);
      } finally {
        acting.current = false;
      }
    });
  };

  return (
    <>
      <div className={styles.dialogHead}>
        <h2 id="calendar-detail-title" className={styles.dialogTitle}>{item.title}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <dl className={styles.details}>
        <div><dt>Type</dt><dd>{filterLabel(item.type)}{item.done ? ' · Done' : ''}</dd></div>
        <div><dt>Day</dt><dd>{fullDayLabel(item.day)}</dd></div>
        {item.time && <div><dt>Time</dt><dd>{item.time}</dd></div>}
        {item.jobName && <div><dt>Job</dt><dd>{item.jobName}</dd></div>}
      </dl>
      {item.type === 'email' && <p className="hint">An email about this job arrived on this day. It is not the interview itself.</p>}
      {item.suggested && invitation && (
        <p className={styles.suggestedNote}>
          <span className={styles.suggestedTag}>Suggested</span>
          From an email. Nothing changes on your calendar until you choose.
        </p>
      )}
      {item.notes && <p className={styles.notes}>{item.notes}</p>}
      {invitation && <InterviewInvite invite={invitation} onDone={onClose} />}
      {error && <p role="alert" className="problem">{error}</p>}
      {confirming ? (
        <div className={styles.confirm}>
          <p>Delete “{item.title}”? You can’t undo this.</p>
          <div className={styles.dialogFoot}>
            <Button ref={cancelRef} disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete'}</Button>
          </div>
        </div>
      ) : (
        <div className={styles.dialogFoot}>
          {derived || invitation ? (
            item.jobId ? <Button asChild><Link href={`/jobs/${item.jobId}`} onClick={onClose}>Open job</Link></Button> : null
          ) : (
            <>
              <Button disabled={busy} onClick={onEdit}>Edit</Button>
              {item.source === 'activity' && (
                <Button disabled={busy} onClick={toggleDone}>
                  {item.done ? 'Reopen' : 'Done'}
                </Button>
              )}
              <Button ref={deleteRef} variant="danger" disabled={busy} onClick={() => setConfirming(true)}>Delete</Button>
            </>
          )}
        </div>
      )}
      {derived && item.jobId && <p className="hint">Change this on the job page.</p>}
    </>
  );
}

function EntryDialog({ titleId, initialDay, item, jobs, onClose, onSaved }: {
  titleId: string;
  initialDay: string;
  /** Present when editing a scheduled item or one of the owner's own entries. */
  item?: CalendarItem;
  jobs: CalendarJob[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!item;
  const initialType: FormType = item
    ? (isActivityType(item.type) ? item.type : 'mine')
    : (jobs.length ? 'follow-up' : 'mine');
  const [type, setType] = useState<FormType>(initialType);
  const [jobId, setJobId] = useState(item?.jobId ?? '');
  const [title, setTitle] = useState(item?.type === 'mine' ? item.title : '');
  const [day, setDay] = useState(item?.day ?? initialDay);
  const [time, setTime] = useState(item?.time ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const saving = useRef(false);
  const errorId = useId();

  const options = editing
    ? FORM_TYPES.filter((option) => (item?.type === 'mine' ? option.value === 'mine' : option.value !== 'mine'))
    : FORM_TYPES;
  const jobType = type !== 'mine';
  const showTime = type === 'interview' || type === 'mine';
  const lockedJob = editing && item?.source === 'activity';
  const selectedJob = jobs.find((job) => job.id === jobId);
  const jobLabel = selectedJob?.label ?? item?.jobName ?? 'Untitled job';

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving.current) return;
    setError('');
    if (jobType && !jobId) {
      setError('Choose a job.');
      return;
    }
    const data = new FormData();
    data.set('day', day);
    data.set('time', showTime ? time : '');
    data.set('notes', notes);
    if (type === 'mine') data.set('title', title);
    else data.set('kind', type);

    saving.current = true;
    start(async () => {
      try {
        if (type === 'mine') {
          const result: FormResult = item
            ? await saveCalendarEntryAction(item.entryId!, null, data)
            : await addCalendarEntryAction(null, data);
          if (result.message === (item ? 'Saved.' : 'Added.')) onSaved();
          else setError(result.message);
        } else {
          const result: FormResult = item
            ? await saveActivityAction(item.activityId!, null, data)
            : await addActivityAction(jobId, null, data);
          if (result.message === (item ? 'Rescheduled.' : 'Scheduled.')) onSaved();
          else setError(result.message);
        }
      } catch {
        setError(SAVE_FAILED);
      } finally {
        saving.current = false;
      }
    });
  };

  return (
    <>
      <div className={styles.dialogHead}>
        <h2 id={titleId} className={styles.dialogTitle}>{editing ? 'Edit entry' : 'Add entry'}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <form className={styles.form} onSubmit={submit} noValidate>
        <label className="field">
          <span>Type</span>
          <select
            name="type"
            value={type}
            disabled={editing}
            onChange={(event) => {
              setType(event.target.value as FormType);
              setError('');
            }}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>

        {jobType && (
          <label className="field">
            <span>Job</span>
            <select
              name="jobId"
              value={jobId}
              disabled={lockedJob}
              aria-required="true"
              onChange={(event) => {
                setJobId(event.target.value);
                setError('');
              }}
            >
              <option value="">Choose a job</option>
              {jobs.map((job) => <option key={job.id} value={job.id}>{job.label}</option>)}
              {lockedJob && !selectedJob && <option value={jobId}>{jobLabel}</option>}
            </select>
          </label>
        )}

        {type === 'mine' && (
          <label className="field">
            <span>Title</span>
            <input
              type="text"
              name="title"
              value={title}
              maxLength={200}
              placeholder="Career fair"
              aria-required="true"
              onChange={(event) => {
                setTitle(event.target.value);
                setError('');
              }}
            />
          </label>
        )}

        <div className={styles.formRow}>
          <label className="field">
            <span>Day</span>
            <input
              type="date"
              name="day"
              value={day}
              aria-required="true"
              onChange={(event) => {
                setDay(event.target.value);
                setError('');
              }}
            />
          </label>
          {showTime && (
            <label className="field">
              <span>{type === 'interview' ? 'Time' : 'Time (optional)'}</span>
              <input
                type="time"
                name="time"
                value={time}
                aria-required={type === 'interview' || undefined}
                onChange={(event) => {
                  setTime(event.target.value);
                  setError('');
                }}
              />
            </label>
          )}
        </div>

        <label className="field">
          <span>Notes</span>
          <textarea
            name="notes"
            rows={3}
            value={notes}
            maxLength={2_000}
            placeholder="What you need to remember"
            onChange={(event) => {
              setNotes(event.target.value);
              setError('');
            }}
          />
        </label>

        {type === 'interview' && <p className="hint">An interview needs a time of day. The time is shown as you enter it.</p>}
        {!editing && jobType && jobs.length === 0 && <p className="hint">Add a job first to schedule something for it.</p>}
        {error && <p id={errorId} role="alert" className="problem">{error}</p>}
        <div className={styles.dialogFoot}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add entry'}
          </Button>
        </div>
      </form>
    </>
  );
}
