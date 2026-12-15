import { useCurrentFrame } from 'remotion';
import { Camera, Caption, Chip, Cursor, In, SceneFade, k } from '../kit';
import { DemoNote, WebApp } from '../mock';

/** Scene 4: the job lands on the board, then the job page keeps its history. */
const COLS = [
  { name: 'To send', c: 'var(--s-filled)', cards: [['Lindenberg Bank', 'Business Analyst', 'Deadline Fri']] },
  { name: 'Applied', c: 'var(--s-applied)', cards: [['Hafenwerk Studio', 'Frontend Developer', '33 days ago'], ['Brightwater Labs', 'Data Analyst', '16 days ago']] },
  { name: 'Interviewing', c: 'var(--s-interviewing)', cards: [['Elbtal Energie', 'UX Researcher', 'Thu 10:00']] },
  { name: 'Offer', c: 'var(--s-offer)', cards: [] },
  { name: 'Rejected', c: 'var(--s-rejected)', cards: [['Kranich Logistik', 'Product Designer', '17 days ago']] },
] as const;

export const Track = ({ duration }: { duration: number }) => {
  const f = useCurrentFrame();
  const page = f >= 150;
  return (
    <SceneFade duration={duration}>
      <Caption kicker="4 · Tracking" head="Every job lands on your board." sub="The moment you send, it is saved with its status, dates and history." />
      <Camera keys={[k(0, 600, 271, 1), k(24, 600, 300, 1.12), k(120, 600, 300, 1.12), k(150, 600, 271, 1), k(176, 600, 271, 1), k(duration, 600, 285, 1.07)]}>
        <WebApp page="Jobs" url="jobs.yourserver.example/jobs">
          {!page ? (
            <>
              <div className="ptitle">Jobs</div>
              <div className="pmeta">6 jobs on your board</div>
              <div className="cols">
                {COLS.map((c) => (
                  <div className="col" key={c.name}>
                    <h3><span className="chip" style={{ '--c': c.c } as React.CSSProperties}>{c.name}</span></h3>
                    {c.cards.map(([a, b, m]) => <div className="kc" key={a}><b>{a}</b><span>{b}</span><br /><span>{m}</span></div>)}
                    {c.name === 'Applied' && f >= 34 && (
                      <In at={34} dur={14} dy={-14}><div className="kc new"><b>Nordlicht Software</b><span>Frontend Developer</span><br /><span>Applied today</span></div></In>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <JobPage />
          )}
          <DemoNote />
        </WebApp>
        <Cursor path={[{ at: 60, x: 620, y: 400 }, { at: 124, x: 470, y: 330 }]} clicks={[130]} />
      </Camera>
    </SceneFade>
  );
};

const JobPage = () => (
  <In at={150} dur={12} dy={6}>
    <div className="ptitle">Frontend Developer</div>
    <div className="pmeta" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>Nordlicht Software GmbH · Hamburg <Chip s="applied" /></div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
      <div className="row" style={{ display: 'block', padding: 14 }}>
        <div className="sm" style={{ marginBottom: 6 }}>Timeline</div>
        <div className="tl">
          <In at={176} dur={10} dy={6}><div><i className="d" style={{ '--c': 'var(--s-applied)' } as React.CSSProperties} /><span>Applied</span><span className="t">Today</span></div></In>
          <In at={192} dur={10} dy={6}><div><i className="d" style={{ '--c': 'var(--s-filled)' } as React.CSSProperties} /><span>Form filled by izipply</span><span className="t">Today</span></div></In>
          <In at={208} dur={10} dy={6}><div><i className="d" style={{ '--c': 'var(--text-3)' } as React.CSSProperties} /><span>Saved from the application page</span><span className="t">Today</span></div></In>
        </div>
      </div>
      <div className="row" style={{ display: 'block', padding: 14 }}>
        <div className="sm" style={{ marginBottom: 6 }}>On this page</div>
        <In at={196} dur={10} dy={6}><div style={{ padding: '6px 0' }}>Schedule · follow-ups, deadlines, interviews</div></In>
        <In at={212} dur={10} dy={6}><div style={{ padding: '6px 0' }}>Replies from this company, from your email</div></In>
        <In at={228} dur={10} dy={6}><div style={{ padding: '6px 0' }}>Requirements, resume fit, interview notes</div></In>
      </div>
    </div>
  </In>
);
