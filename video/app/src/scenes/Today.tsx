import { Camera, Caption, Chip, In, SceneFade, k } from '../kit';
import { DemoNote, WebApp } from '../mock';

/** Scene 5: the Today dashboard answers one question: what needs me today? */
export const Today = ({ duration }: { duration: number }) => (
  <SceneFade duration={duration}>
    <Caption kicker="5 · Your dashboard" head="Today shows what needs you." sub="Replies to check, what is coming up, and nothing else." />
    <Camera keys={[k(0, 600, 271, 1), k(30, 640, 250, 1.12), k(duration, 640, 300, 1.12)]}>
      <WebApp page="Today" url="jobs.yourserver.example/">
        <div className="ptitle">Today</div>
        <div className="pmeta">2 things need you</div>
        <div className="sec">
          <h3>Replies to check <span className="cnt">2</span></h3>
          <In at={24} dur={12}><div className="row"><span className="co">Brightwater Labs</span><span className="sm">Invitation to a first interview</span><span className="push"><Chip s="interviewing" /><span className="b pri">Accept</span><span className="b">Ignore</span></span></div></In>
          <In at={36} dur={12}><div className="row"><span className="co">Hafenwerk Studio</span><span className="sm">Your application as Frontend Developer</span><span className="push"><Chip s="rejected" /><span className="b pri">Accept</span><span className="b">Ignore</span></span></div></In>
        </div>
        <div className="sec">
          <h3>Schedule <span className="cnt">2</span></h3>
          <In at={60} dur={12}><div className="row"><span className="chip" style={{ '--c': 'var(--s-interviewing)' } as React.CSSProperties}>Interview</span><span className="co">Elbtal Energie</span><span className="push sm">Thu 10:00</span></div></In>
          <In at={72} dur={12}><div className="row"><span className="chip" style={{ '--c': 'var(--s-filled)' } as React.CSSProperties}>Deadline</span><span className="co">Lindenberg Bank</span><span className="push sm">Fri</span></div></In>
        </div>
        <div className="sec">
          <h3>Not sent yet <span className="cnt">1</span></h3>
          <In at={96} dur={12}><div className="row"><span className="co">Lindenberg Bank</span><span className="sm">Business Analyst</span><span className="push"><Chip s="filled" /></span></div></In>
        </div>
        <DemoNote />
      </WebApp>
    </Camera>
  </SceneFade>
);
