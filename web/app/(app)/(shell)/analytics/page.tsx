import type { Metadata } from 'next';
import Link from 'next/link';
import { STATUS_LABEL } from '@shared/types';
import { sourceLabel } from '@shared/list-view';
import { ChartTypePicker, OutcomeBreakdown, WeeklyActivity } from '@/components/AnalyticsCharts';
import { PageHydration } from '@/components/hydration-mark';
import { analytics, durationLabel, rangeLabel, rangePresets, resolveRange, weekDays, weekJobs, weekLabel } from '@/lib/analytics';
import { oneDecimal, percent, width } from '@/lib/analytics-format';
import { requireOwner } from '@/lib/auth';
import { dayOf, shortDate, timeZone } from '@/lib/dates';
import { db } from '@/lib/db';
import styles from './analytics.module.css';

export const metadata: Metadata = { title: 'Analytics' };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export default async function Analytics({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[]; week?: string | string[] }>;
}) {
  await requireOwner();
  const now = new Date();
  const params = await searchParams;
  const range = resolveRange(one(params.from), one(params.to), now);
  const data = await analytics(db, range);
  const wantedWeek = one(params.week);
  const selectedWeek = data.weeks.some((week) => week.week === wantedWeek) ? wantedWeek : undefined;
  const countedJobs = selectedWeek ? await weekJobs(db, range, selectedWeek) : [];
  const rangeQuery = `from=${range.from}&to=${range.to}`;

  const today = dayOf(now);
  const zone = timeZone.replace(/_/g, ' ');
  const endYear = Number(range.to.slice(0, 4));
  const presets = rangePresets(now).map((preset) => ({
    ...preset,
    current: preset.from === range.from && preset.to === range.to,
    // Twelve weeks is the default, so its address stays clean.
    href: preset.label === '12 weeks' ? '/analytics' : `/analytics?from=${preset.from}&to=${preset.to}`,
  }));

  const weeks = data.weeks.map((week) => ({
    ...week,
    label: weekLabel(week.week, endYear),
    days: rangeLabel(weekDays(week.week, range)),
    href: selectedWeek === week.week
      ? `/analytics?${rangeQuery}`
      : `/analytics?${rangeQuery}&week=${week.week}`,
  }));
  const chartLabel = `Applications sent each week from ${rangeLabel(range)}`;

  // Sent is the denominator; every later stage counts a job once, however far it got.
  const steps = [
    { key: 'sent', label: 'Sent', count: data.sent, tone: 's-applied', from: null },
    { key: 'heard', label: 'Heard back', count: data.heard, tone: styles.neutral, from: { label: 'sent', count: data.sent, missing: 'without a reply' } },
    { key: 'interviewing', label: 'Interviewed', count: data.interviewing, tone: 's-interviewing', from: { label: 'heard back', count: data.heard, missing: 'without an interview' } },
    { key: 'offers', label: 'Offer', count: data.offers, tone: 's-offer', from: { label: 'interviewed', count: data.interviewing, missing: 'without an offer' } },
  ];
  const outcomes = [
    { key: 'offer', label: 'Offer', tone: 's-offer', count: data.outcomes.offer },
    { key: 'interviewing', label: 'Interviewing', tone: 's-interviewing', count: data.outcomes.interviewing },
    { key: 'waiting', label: 'Still waiting', tone: 's-applied', count: data.outcomes.waiting },
    { key: 'rejected', label: 'Rejected', tone: 's-rejected', count: data.outcomes.rejected },
    // Only worth a line when it happened.
    ...(data.outcomes.noResponse
      ? [{ key: 'noResponse', label: 'No response', tone: styles.neutral, count: data.outcomes.noResponse }]
      : []),
    ...(data.outcomes.withdrawn
      ? [{ key: 'withdrawn', label: 'Withdrawn', tone: 's-withdrawn', count: data.outcomes.withdrawn }]
      : []),
  ];
  const mostSent = Math.max(1, ...data.sources.map((source) => source.sent));
  const { count: replies, medianDays, averageDays } = data.firstResponse;

  return (
    <>
      <div className="topbar page-head">
        <div>
          <h1 className="crumb">Analytics</h1>
          <p className="page-meta">
            {rangeLabel(range)} · {plural(data.weeks.length, 'week')} · weeks start Monday in {zone}.
          </p>
        </div>
        <div className="topbar-actions">
          <Link href="/analytics/efforts" className="btn">Report</Link>
        </div>
      </div>

      <div className={`content ${styles.page}`}>
        <header className={styles.lede}>
          <div className={styles.controls}>
            <div className={styles.viewControls}>
              <nav className={styles.presets} aria-label="Quick ranges">
                {presets.map((preset) => (
                  <Link key={preset.label} href={preset.href} aria-current={preset.current ? 'true' : undefined}>
                    {preset.label}
                  </Link>
                ))}
              </nav>
              <ChartTypePicker />
            </div>
            {/* Keyed by the range: a preset is a client navigation, which would keep the old input values. */}
            <form
              key={`${range.from}:${range.to}`}
              className={styles.range}
              method="get"
              action="/analytics"
              aria-label="Date range"
            >
              <label className={`field ${styles.dateField}`}>
                <span>From</span>
                <input type="date" name="from" defaultValue={range.from} max={today} />
              </label>
              <label className={`field ${styles.dateField}`}>
                <span>To</span>
                <input type="date" name="to" defaultValue={range.to} max={today} />
              </label>
              <button type="submit" className="btn">Show</button>
            </form>
          </div>
        </header>

        {data.sent === 0 ? (
          <section className={styles.empty} aria-labelledby="analytics-empty-h">
            <h2 id="analytics-empty-h">No applications sent in this range</h2>
            <p>Pick a longer range above to include earlier applications. Jobs you saved but haven’t sent stay out of the count.</p>
            <div className="row">
              <Link href="/board" className="btn">Open the board</Link>
              <Link href="/jobs/new" className="btn primary">Add job</Link>
            </div>
          </section>
        ) : (
          <>
            <dl className="stats">
              <div className="stat">
                <dt>Sent</dt>
                <dd>{data.sent}<span>{data.summary.active} still open</span></dd>
              </div>
              <div className="stat">
                <dt>Response rate</dt>
                <dd>{percent(data.heard, data.sent)}<span>{data.heard} of {data.sent}</span></dd>
              </div>
              <div className="stat">
                <dt>Interview rate</dt>
                <dd>{percent(data.interviewing, data.sent)}<span>{data.interviewing} of {data.sent}</span></dd>
              </div>
              <div className="stat">
                <dt>Avg / week</dt>
                <dd>{oneDecimal(data.summary.perWeek)}<span>over {plural(data.weeks.length, 'week')}</span></dd>
              </div>
            </dl>

            <section className={styles.panel} aria-labelledby="weekly-h">
              <div className={styles.panelHead}>
                <h2 id="weekly-h">Weekly activity</h2>
                <p>
                  What you sent each week, and how far those applications have got. Recent weeks have
                  had less time to hear back.
                </p>
              </div>
              <WeeklyActivity
                key={`${range.from}:${range.to}`}
                weeks={weeks}
                average={data.summary.perWeek}
                label={chartLabel}
              />
            </section>

            <div className={styles.grid}>
              <section className={styles.panel} aria-labelledby="outcomes-h" aria-describedby="outcomes-note">
                <div className={styles.panelHead}>
                  <h2 id="outcomes-h">What came back</h2>
                  <p>Of the {plural(data.sent, 'application')} sent in this range.</p>
                </div>

                <ol className={styles.funnel}>
                  {steps.map((step) => (
                    <li key={step.key} className={`${styles.step} ${step.tone}`} data-step={step.key}>
                      <div className={styles.stepHead}>
                        <span className="status">{step.label}</span>
                        <span className={styles.stepValue}>
                          <strong>{step.count}</strong>
                          <span>
                            {percent(step.count, data.sent)}
                            <span className={styles.srOnly}> of {data.sent} sent</span>
                          </span>
                        </span>
                      </div>
                      {/* The faint part is the stage before: what it holds beyond the bar got no further. */}
                      <span className={styles.funnelTrack} aria-hidden="true">
                        {step.from && <span className={styles.ghost} style={{ width: width(step.from.count, data.sent) }} />}
                        <span className={styles.fill} style={{ width: width(step.count, data.sent) }} />
                      </span>
                      {step.from && step.from.count > 0 && (
                        <p className={styles.drop}>
                          {percent(step.count, step.from.count)} of {step.from.label}, {step.from.count - step.count} {step.from.missing}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>

                <OutcomeBreakdown outcomes={outcomes} sent={data.sent} />

                <div className={styles.block}>
                  <h3>Time to first response</h3>
                  {medianDays === null || averageDays === null ? (
                    <p className={styles.response}>No replies to these applications yet.</p>
                  ) : (
                    <p className={styles.response}>
                      <strong>{oneDecimal(medianDays)} {medianDays === 1 ? 'day' : 'days'}</strong> median,{' '}
                      {oneDecimal(averageDays)} on average, across {replies} {replies === 1 ? 'reply' : 'replies'}.
                    </p>
                  )}
                </div>

                <p className={styles.note} id="outcomes-note">
                  Heard back is counted from the status changes you confirmed — a job that ever reached
                  interviewing, offer or rejected — not from every email reply. A rejection alone
                  doesn’t count as an interview; interviewed includes offers. No response is applications
                  you closed as no response: not answered, and never counted as a rejection. Each job
                  counts once, and deleted jobs and jobs you never sent stay out.
                </p>
              </section>

              <section className={styles.panel} aria-labelledby="sources-h">
                <div className={styles.panelHead}>
                  <h2 id="sources-h">Sources</h2>
                  <p>Where you applied, and how often each one wrote back.</p>
                </div>
                <table className={styles.sources}>
                  <thead>
                    <tr>
                      <th scope="col">Source</th>
                      <th scope="col">Applications</th>
                      <th scope="col">Interviewed</th>
                      <th scope="col">Heard back</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((source) => (
                      <tr key={source.source} data-source={source.source}>
                        <th scope="row">{source.source}</th>
                        <td>
                          <span className={styles.barCell}>
                            <span className={styles.track} aria-hidden="true">
                              <span className={styles.volume} style={{ width: width(source.sent, mostSent) }} />
                            </span>
                            <span className={styles.number}>{source.sent}</span>
                          </span>
                        </td>
                        <td>
                          <span className={styles.barCell}>
                            <span className={styles.track} aria-hidden="true">
                              <span className={styles.rate} style={{ width: width(source.interviewing, source.sent) }} />
                            </span>
                            <span className={styles.number}>
                              {percent(source.interviewing, source.sent)}
                              <span className={styles.srOnly}>, {source.interviewing} of {source.sent} reached interviewing or later</span>
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className={styles.barCell}>
                            <span className={styles.track} aria-hidden="true">
                              <span className={styles.rate} style={{ width: width(source.heard, source.sent) }} />
                            </span>
                            <span className={styles.number}>
                              {percent(source.heard, source.sent)}
                              <span className={styles.srOnly}>, {source.heard} of {source.sent}</span>
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className={styles.note}>
                  Interviewed is the share that reached interviewing or offer; a rejection without an
                  interview doesn’t count. Each source is the posting’s site, as recorded when the job was added.
                </p>
              </section>

              <section className={`${styles.panel} ${styles.stagesPanel}`} aria-labelledby="stages-h">
                <div className={styles.panelHead}>
                  <h2 id="stages-h">Average time in stage</h2>
                  <p>How long these applications sat in each stage before the next confirmed change.</p>
                </div>
                {data.stages.length ? (
                  <ul className={styles.stages}>
                    {data.stages.map((stage) => (
                      <li key={stage.status} className={`s-${stage.status}`} data-stage={stage.status}>
                        <span className="status">{STATUS_LABEL[stage.status]}</span>
                        <span className={styles.stageDays}>{durationLabel(stage.days)}</span>
                        <span className={styles.stageSpans}>
                          {stage.spans} {stage.spans === 1 ? 'change' : 'changes'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.note}>No stage has been completed yet in this range.</p>
                )}
                <p className={styles.note}>
                  Time in stage is worked out from the status timeline: the gap between one confirmed
                  change and the next. A stage that is still running has no end yet, so it isn’t
                  counted. Nothing is stored, so a corrected date moves the average too.
                </p>
              </section>
            </div>

            {selectedWeek && (
              <section className={styles.panel} aria-labelledby="week-jobs-h">
                <div className={styles.panelHead}>
                  <h2 id="week-jobs-h">Week of {weekLabel(selectedWeek, endYear)}</h2>
                  <p>
                    The {countedJobs.length} {countedJobs.length === 1 ? 'application' : 'applications'} counted
                    in that week. <Link href={`/analytics?${rangeQuery}`}>Close</Link>
                  </p>
                </div>
                {countedJobs.length ? (
                  <ul className={`list ${styles.weekList}`}>
                    {countedJobs.map((job) => (
                      <li key={job.id}>
                        <Link href={`/jobs/${job.id}`}>
                          <span className="who">
                            <strong>{job.company || 'Unknown company'}</strong>
                            <span>{job.title || 'Untitled role'}</span>
                          </span>
                          <span className={`status s-${job.status}`}>{STATUS_LABEL[job.status]}</span>
                          <span className={styles.weekSource}>{job.source ? sourceLabel(job.source) : 'No source'}</span>
                          <time dateTime={job.appliedAt.toISOString()}>{shortDate(job.appliedAt)}</time>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.note}>No applications were sent in that week inside this range.</p>
                )}
              </section>
            )}
          </>
        )}
      </div>
      <PageHydration />
    </>
  );
}
