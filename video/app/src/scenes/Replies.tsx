import type { CSSProperties } from 'react';
import { useCurrentFrame } from 'remotion';
import { Camera, Caption, Cursor, In, SceneFade, k, ramp } from '../kit';
import { DemoNote } from '../mock';

/** Scene 6: how izipply decides what an email means. A made-up inbox, one mail at a time. */
interface Mail { from: string; subject: string; before: string; phrase: string; after: string; auto?: string; kind?: 'interviewing' | 'rejected'; match?: string; start: number; len: number; job: string }
const MAILS: Mail[] = [
  { from: 'Job alerts', subject: '12 new Frontend jobs for you', before: 'Jobs picked for you this week. ', phrase: 'Unsubscribe', after: ' from alerts.', auto: 'Job alert', start: 20, len: 70, job: '' },
  { from: 'Candidate feedback', subject: 'How was your application experience?', before: 'Take our two-minute ', phrase: 'survey', after: ' and tell us.', auto: 'Survey', start: 90, len: 70, job: '' },
  { from: 'Brightwater Labs', subject: 'Invitation to a first interview', before: 'Thanks for applying. We would like to ', phrase: 'invite you to a first interview', after: ' next week.', kind: 'interviewing', match: 'invite you … interview', start: 160, len: 130, job: 'Brightwater Labs, Data Analyst' },
  { from: 'Hafenwerk Studio', subject: 'Your application as Frontend Developer', before: 'After careful review, we will ', phrase: 'not be moving forward', after: ' with your application.', kind: 'rejected', match: 'not be moving forward', start: 290, len: 130, job: 'Hafenwerk Studio, Frontend Developer' },
];
const COLOR = { interviewing: 'var(--s-interviewing)', rejected: 'var(--s-rejected)' } as const;
const LABEL = { interviewing: 'Interviewing', rejected: 'Rejected' } as const;

export const Replies = ({ duration }: { duration: number }) => {
  const f = useCurrentFrame();
  const cur = MAILS.find((m) => f >= m.start && f < m.start + m.len) ?? (f < 20 ? MAILS[0] : MAILS[3]);
  const lf = f - cur.start;
  return (
    <SceneFade duration={duration}>
      <Caption kicker="6 · Your replies, sorted" head="How izipply reads an email." sub="It suggests a status. Nothing changes until you accept." />
      <Camera keys={[k(0, 600, 271, 1), k(duration, 600, 271, 1)]}>
        <div style={{ position: 'absolute', inset: 0, background: 'var(--bg)', display: 'grid', gridTemplateColumns: '300px 1fr 300px', gap: 24, padding: 22 }}>
          {/* inbox */}
          <div>
            <Label>Your Gmail</Label>
            {MAILS.map((m) => {
              const seen = f >= m.start;
              const done = f >= m.start + m.len - 14;
              const active = f >= m.start && f < m.start + m.len;
              return (
                <In key={m.subject} at={m.start - 14} dur={10} dy={8} style={{ marginBottom: 8, opacity: undefined }}>
                  <div className="row" style={{ display: 'block', padding: '9px 12px', marginBottom: 0, borderColor: active ? 'var(--accent)' : undefined, boxShadow: active ? '0 0 0 3px rgb(86 206 183 / .18)' : undefined, opacity: seen && done && m.auto ? 0.45 : 1 }}>
                    <div className="co" style={{ fontSize: 13 }}>{m.from}</div>
                    <div className="sm" style={{ fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.subject}</div>
                    {done && <div style={{ marginTop: 6, fontSize: 12, fontWeight: 500, color: m.auto ? 'var(--text-3)' : COLOR[m.kind!] }}>{m.auto ? `Ignored: ${m.auto.toLowerCase()}` : `Suggested: ${LABEL[m.kind!]}`}</div>}
                  </div>
                </In>
              );
            })}
          </div>

          {/* the reader: three checks */}
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <Label>What izipply sees</Label>
            <div className="row" style={{ display: 'block', padding: '14px 16px', marginBottom: 0 }}>
              <div className="co" style={{ fontSize: 15 }}>{cur.subject}</div>
              <div className="sm" style={{ fontSize: 14, marginTop: 4 }}>
                {cur.before}
                <span style={{ background: lf >= (cur.auto ? 24 : 54) ? (cur.auto ? 'rgb(143 142 148 / .28)' : 'rgb(86 206 183 / .38)') : 'transparent', color: 'var(--text)', borderRadius: 4, padding: '0 3px' }}>{cur.phrase}</span>
                {cur.after}
              </div>
            </div>
            <Step n={1} title="Is it automated mail?" at={cur.start + 14} lf={f} run={lf >= 14} res={cur.auto ? { t: `Yes: ${cur.auto.toLowerCase()}. Never filed, never sent to a model.`, c: 'var(--text-3)' } : { t: 'No. A person at the company wrote this.', c: 'var(--success)' }} />
            {!cur.auto && <Step n={2} title="Which phrase gives it away?" at={cur.start + 48} lf={f} run={lf >= 48} res={{ t: `“${cur.match}” means ${LABEL[cur.kind!].toLowerCase()}.`, c: COLOR[cur.kind!] }} />}
            {!cur.auto && <Step n={3} title="Jev double-checks (optional)" at={cur.start + 82} lf={f} run={lf >= 82} res={{ t: `Agrees: ${LABEL[cur.kind!].toLowerCase()}, 94% sure.`, c: 'var(--accent-text)' }} />}
          </div>

          {/* outcome */}
          <div>
            <Label>Today · Replies to check</Label>
            {MAILS.filter((m) => !m.auto).map((m) => {
              const at = m.start + m.len - 14;
              const accepted = f >= (m.kind === 'interviewing' ? 450 : 478);
              return (
                <In key={m.subject} at={at} dur={12} dy={10} style={{ marginBottom: 10 }}>
                  <div className="row" style={{ display: 'block', padding: '12px 14px', marginBottom: 0 }}>
                    <div className="co">{m.from}</div>
                    <div className="sm" style={{ fontSize: 12.5, marginBottom: 8 }}>{m.subject}</div>
                    <span className="chip" style={{ '--c': COLOR[m.kind!] } as CSSProperties}>{accepted ? `Moved to ${LABEL[m.kind!]}` : `Suggested: ${LABEL[m.kind!]}`}</span>
                    {!accepted && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><span className="b pri">Accept</span><span className="b">Ignore</span></div>}
                  </div>
                </In>
              );
            })}
            {f >= 500 && <In at={500} dur={12} dy={6}><div style={{ marginTop: 14, color: 'var(--accent-text)', fontSize: 14, fontWeight: 600 }}>Jobs moved because you said so.</div></In>}
          </div>
          <DemoNote />
        </div>
        <Cursor path={[{ at: 400, x: 900, y: 430 }, { at: 446, x: 925, y: 150 }, { at: 474, x: 925, y: 258 }]} clicks={[450, 478]} />
      </Camera>
    </SceneFade>
  );
};

const Label = ({ children }: { children: string }) => <div style={{ fontSize: 13, color: 'var(--text-2)', fontWeight: 600, marginBottom: 10 }}>{children}</div>;

const Step = ({ n, title, at, lf, run, res }: { n: number; title: string; at: number; lf: number; run: boolean; res: { t: string; c: string } }) => (
  <In at={at - 10} dur={10} dy={6}>
    <div className="row" style={{ display: 'grid', gridTemplateColumns: '26px 1fr', gap: 12, marginBottom: 0, padding: '11px 14px', borderColor: run ? res.c : undefined, opacity: ramp(lf, [at - 10, at], [0.5, 1]) }}>
      <span style={{ width: 24, height: 24, borderRadius: 7, display: 'grid', placeItems: 'center', background: run ? res.c : 'var(--bg-control)', color: run ? 'var(--on-accent)' : 'var(--text-2)', fontWeight: 700, fontSize: 13 }}>{n}</span>
      <div>
        <div className="co">{title}</div>
        <div style={{ color: run ? res.c : 'var(--text-3)', fontSize: 13, minHeight: 20 }}>{run ? res.t : 'Checking…'}</div>
      </div>
    </div>
  </In>
);
