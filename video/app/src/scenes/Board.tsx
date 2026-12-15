import { Browser, Camera, Caption, Cursor, In, SceneFade, k } from '../kit';
import { CoLogo } from '../mock';

/** Scene 2: izipply marks jobs you already handled, right in the search results. */
const JOBS = [
  { co: 'Hafenwerk Studio', role: 'Frontend Developer', loc: 'Hamburg', color: '#6b7a99', tag: ['Applied · 12 Nov', 'var(--s-applied)'], at: 52, kind: 'full' },
  { co: 'Kranich Logistik', role: 'Product Designer', loc: 'Remote', color: '#a8645c', tag: ['Rejected · 28 Nov', 'var(--s-rejected)'], at: 92, kind: 'full' },
  { co: 'Nordlicht Software', role: 'Frontend Developer', loc: 'Hamburg', color: '#4f8f86', tag: null, at: 0, kind: '' },
  { co: 'Elbtal Energie', role: 'UX Researcher', loc: 'Hamburg', color: '#8a7a4e', tag: ['Applied · 6 Dec', 'var(--s-applied)'], at: 132, kind: 'full' },
  { co: 'Brightwater Labs', role: 'Senior Frontend Engineer', loc: 'Berlin', color: '#5b6fa6', tag: ['Applied here before', 'var(--s-applied)'], at: 172, kind: 'weak ring' },
] as const;

export const Highlights = ({ duration }: { duration: number }) => (
  <SceneFade duration={duration}>
    <Caption kicker="1 · On the job board" head="Spot the jobs you already handled." sub="izipply marks them right in your search results." />
    <Camera keys={[k(0, 600, 271, 1), k(36, 190, 280, 1.4), k(220, 190, 280, 1.4), k(256, 600, 271, 1), k(360, 600, 271, 1)]}>
      <Browser url="linkedin.com/jobs/search">
        <div className="site">
          <div className="site-top"><div className="logo" /><div className="search">Frontend Developer · Hamburg</div></div>
          <div className="site-body">
            <div className="list">
              <div className="list-h">5 results</div>
              {JOBS.map((j) => {
                const tag = j.tag;
                const shown = tag && true;
                return (
                  <JobCard key={j.co} job={j} shown={!!shown} />
                );
              })}
            </div>
            <div className="detail">
              <h2>Frontend Developer</h2>
              <div className="meta">Nordlicht Software · Hamburg · 2 days ago</div>
              <span className="apply">Apply</span>
              <div className="lines"><i style={{ width: '90%' }} /><i style={{ width: '80%' }} /><i style={{ width: '86%' }} /><i style={{ width: '60%' }} /></div>
            </div>
          </div>
        </div>
      </Browser>
      <Legend />
      <Cursor path={[{ at: 292, x: 760, y: 440 }, { at: 332, x: 190, y: 322 }]} clicks={[336]} />
    </Camera>
  </SceneFade>
);

import { useCurrentFrame } from 'remotion';
const JobCard = ({ job, shown }: { job: (typeof JOBS)[number]; shown: boolean }) => {
  const f = useCurrentFrame();
  const on = shown && f >= job.at;
  const tag = job.tag;
  const sel = job.co === 'Nordlicht Software' && f >= 338;
  return (
    <div className={`card ${on ? `mark ${job.kind.includes('weak') ? 'weak' : 'full'}` : ''} ${sel ? 'sel' : ''}`} style={tag ? ({ '--c': tag[1] } as React.CSSProperties) : undefined}>
      <CoLogo name={job.co} color={job.color} />
      <div>
        <h4>{job.role}</h4>
        <div className="co">{job.co} · {job.loc}</div>
        {on && tag && <div className={`badge ${job.kind.includes('ring') ? 'ring' : ''}`}>{tag[0]}</div>}
      </div>
    </div>
  );
};

/** What the bar colours mean, drawn beside the page while the camera is on the list. */
const Legend = () => (
  <In at={262} dur={14} style={{ position: 'absolute', left: 560, top: 150, width: 560, background: 'var(--bg)', border: '1px solid var(--line-strong)', borderRadius: 14, padding: '18px 22px', boxShadow: '0 16px 40px -12px rgb(0 0 0 / .7)' }}>
    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--accent-text)', marginBottom: 10 }}>izipply, on the page</div>
    {[
      ['var(--s-applied)', 'Blue bar', 'You applied. It stays blue if the job moved on to an interview or an offer.'],
      ['var(--s-rejected)', 'Red bar', 'The company said no.'],
      ['var(--s-applied)', 'Ring and “Applied here before”', 'Another role at this company is already on your list.'],
    ].map(([c, t, d], i) => (
      <In key={t} at={272 + i * 10} dur={10} dy={6} style={{ display: 'grid', gridTemplateColumns: '14px 1fr', gap: 12, padding: '8px 0', borderTop: i ? '1px solid var(--line)' : 0, color: 'var(--text)', fontSize: 15 }}>
        <span style={{ marginTop: 6, width: 10, height: 10, borderRadius: '50%', background: i === 2 ? 'transparent' : c, boxShadow: i === 2 ? `inset 0 0 0 2px ${c}` : undefined }} />
        <span><b style={{ fontWeight: 600 }}>{t}</b><br /><span style={{ color: 'var(--text-2)' }}>{d}</span></span>
      </In>
    ))}
  </In>
);
