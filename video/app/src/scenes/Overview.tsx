import type { CSSProperties } from 'react';
import { useCurrentFrame } from 'remotion';
import { Camera, Caption, Chip, In, SceneFade, k, ramp, type StatusKey } from '../kit';
import { DemoNote, WebApp } from '../mock';

/** Scene 7: the whole search in one list, then what actually gets answers. */
const ROWS: [string, string, StatusKey, string][] = [
  ['Nordlicht Software', 'Frontend Developer', 'applied', 'Today'],
  ['Brightwater Labs', 'Data Analyst', 'interviewing', 'Replied today'],
  ['Elbtal Energie', 'UX Researcher', 'interviewing', 'Thu 10:00'],
  ['Hafenwerk Studio', 'Frontend Developer', 'rejected', '33 days ago'],
  ['Kranich Logistik', 'Product Designer', 'rejected', '17 days ago'],
  ['Lindenberg Bank', 'Business Analyst', 'filled', 'Deadline Fri'],
];
const WEEKS: [string, number][] = [['Oct 19', 3], ['Oct 26', 5], ['Nov 2', 4], ['Nov 9', 7], ['Nov 16', 6], ['Nov 23', 8], ['Nov 30', 5], ['Dec 7', 6]];

export const Overview = ({ duration }: { duration: number }) => {
  const f = useCurrentFrame();
  const analytics = f >= 140;
  return (
    <SceneFade duration={duration}>
      <Caption kicker="7 · The whole search" head={analytics ? 'See what gets answers.' : 'Every job in one list.'} sub={analytics ? 'Applications per week, and how many got a reply.' : 'Filter by status, sort, and open any job for its full history.'} />
      <Camera keys={[k(0, 600, 271, 1), k(duration, 600, 271, 1)]}>
        {!analytics ? (
          <WebApp page="Jobs" url="jobs.yourserver.example/jobs" badge={0}>
            <div className="ptitle">Jobs</div>
            <div className="pmeta">6 jobs · list view</div>
            {ROWS.map(([co, role, s, when], i) => (
              <In key={co} at={10 + i * 8} dur={10} dy={6}>
                <div className="jobrow"><b>{co}</b><span style={{ color: 'var(--text-2)' }}>{role}</span><span><Chip s={s} /></span><span style={{ color: 'var(--text-2)' }}>{when}</span></div>
              </In>
            ))}
            <DemoNote />
          </WebApp>
        ) : (
          <WebApp page="Analytics" url="jobs.yourserver.example/analytics" badge={0}>
            <div className="ptitle">Analytics</div>
            <div className="pmeta">Last 8 weeks</div>
            <div className="kpis">
              {[['44', 'Applications', 'in 8 weeks'], ['11', 'Replies', '25% answered'], ['4', 'Interviews', '9% of applications'], ['2', 'Offers', 'so far']].map(([v, kk, s], i) => (
                <In key={kk} at={146 + i * 6} dur={10} dy={6}><div className="kpi"><div className="k">{kk}</div><div className="v">{v}</div><div className="s">{s}</div></div></In>
              ))}
            </div>
            <div className="row" style={{ display: 'block', marginTop: 12, padding: '12px 16px' }}>
              <div className="sm">Applications per week</div>
              <div className="bars">
                {WEEKS.map(([w, n], i) => (
                  <div key={w}><i style={{ height: `${ramp(f, [160 + i * 4, 184 + i * 4], [0, n * 15])}px` } as CSSProperties} /><span className="tnum">{w}</span></div>
                ))}
              </div>
            </div>
            <DemoNote />
          </WebApp>
        )}
      </Camera>
    </SceneFade>
  );
};
