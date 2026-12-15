import type { CSSProperties } from 'react';
import { useCurrentFrame } from 'remotion';
import { Browser, Camera, Caption, Cursor, In, Logo, Mark, SceneFade, k, ramp } from '../kit';

/** Scene 3: open the popup, fill the form, answer what is left, send. All coordinates are native px. */
const FIELDS = [
  { label: 'Vorname', value: 'Lena', at: 168 },
  { label: 'Nachname', value: 'Schröder', at: 178 },
  { label: 'PLZ', value: '22767', at: 188 },
  { label: 'Ort', value: 'Hamburg', at: 198 },
  { label: 'Gehaltsvorstellung', value: '75.000 € brutto/Jahr', at: 208 },
  { label: 'Kündigungsfrist', value: '3 Monate zum Monatsende', at: 218 },
] as const;
const ANSWER = 'Ruhige, klare Oberflächen: dafür baue ich gern.';

const PANEL = [
  ['Vorname, Nachname', 'Profile', 'ok'], ['PLZ, Ort', 'Profile', 'ok'], ['Gehaltsvorstellung', 'Profile', 'ok'], ['Kündigungsfrist', 'Profile', 'ok'],
  ['Schon beworben?', 'Saved answer', 'ok'], ['Was reizt dich …?', 'No saved answer', 'need'], ['Datenschutz', 'Consent is yours', 'kept'],
] as const;

export const Fill = ({ duration }: { duration: number }) => {
  const f = useCurrentFrame();
  return (
    <SceneFade duration={duration}>
      <Fade from={0} to={300}><Caption kicker="2 · On the application" head="Fills the form in one click." sub="From details you saved once. German and English forms." /></Fade>
      <Fade from={300} to={duration}><Caption kicker="3 · You stay in control" head="You finish it. You press send." sub="izipply never submits for you, and consent stays yours." at={304} /></Fade>
      <Camera keys={[
        k(0, 600, 271, 1), k(24, 900, 262, 1.2), k(150, 900, 262, 1.2), k(176, 400, 270, 1.45), k(236, 400, 270, 1.45),
        k(262, 600, 271, 1), k(298, 600, 271, 1), k(326, 380, 330, 1.7), k(420, 380, 330, 1.7), k(450, 500, 400, 1.5), k(486, 500, 400, 1.5),
        k(500, 600, 271, 1), k(530, 700, 340, 1.3), k(duration, 700, 340, 1.3),
      ]}>
        <Browser url="careers.nordlicht-software.example/apply" extHot={f >= 60 && f < 156}>
          <div className="career">
            <div className="wrap" style={{ margin: '0 0 0 70px', width: 620 }}>
              {f < 498 ? <Form f={f} /> : <Thanks />}
            </div>
          </div>
        </Browser>

        {f >= 60 && f < 160 && <In at={62} dur={10} dy={-8} style={{ position: 'absolute', left: 848, top: 40 }}><Popup hot={f >= 150} /></In>}
        {f >= 252 && f < 498 && <In at={252} dur={12} style={{ position: 'absolute', left: 868, top: 50 }}><Panel f={f} /></In>}
        {f >= 500 && <In at={500} dur={12} style={{ position: 'absolute', left: 800, top: 440 }}><Sent /></In>}

        <Cursor
          path={[
            { at: 0, x: 560, y: 320 }, { at: 56, x: 1160, y: 20 }, { at: 100, x: 1160, y: 20 }, { at: 148, x: 1000, y: 326 },
            { at: 206, x: 1000, y: 326 }, { at: 300, x: 540, y: 150 }, { at: 328, x: 340, y: 395 }, { at: 400, x: 340, y: 395 },
            { at: 428, x: 112, y: 448 }, { at: 462, x: 112, y: 448 }, { at: 494, x: 138, y: 497 },
          ]}
          clicks={[60, 152, 330, 430, 497]}
        />
      </Camera>
    </SceneFade>
  );
};

const Fade = ({ from, to, children }: { from: number; to: number; children: React.ReactNode }) => {
  const f = useCurrentFrame();
  if (f < from || f >= to) return null;
  const o = Math.min(ramp(f, [from, from + 10], [0, 1]), ramp(f, [to - 10, to], [1, 0]));
  return <div style={{ opacity: from === 0 ? ramp(f, [to - 10, to], [1, 0]) : o }}>{children}</div>;
};

const Form = ({ f }: { f: number }) => {
  const typed = f >= 345 ? ANSWER.slice(0, Math.floor(ramp(f, [345, 405], [0, ANSWER.length]))) : '';
  const yesAt = 228;
  return (
    <>
      <h2>Frontend Developer (m/w/d)</h2>
      <div className="sub">Nordlicht Software GmbH · Hamburg · Bewerbung</div>
      <div className="grid">
        {FIELDS.map((x) => {
          const on = f >= x.at;
          const flash = f >= x.at && f < x.at + 14;
          return (
            <div className="field" key={x.label}>
              <label>{x.label}</label>
              <div className={`in ${flash ? 'on' : ''}`}>{on ? x.value : ''}</div>
            </div>
          );
        })}
        <div className="field wide">
          <label>Hast du dich schon einmal bei uns beworben?</label>
          <div className={`in ${f >= yesAt && f < yesAt + 14 ? 'on' : ''}`}>{f >= yesAt ? 'Nein' : ''}</div>
        </div>
        <div className="field wide">
          <label>Was reizt dich an der Stelle? *</label>
          <div className={`in area ${f >= 240 && f < 345 ? 'need' : f >= 345 && f < 420 ? 'on' : ''}`}>{typed}</div>
        </div>
      </div>
      <div className="consent"><span className={`box ${f >= 432 ? 'on' : ''}`}>{f >= 432 ? '✓' : ''}</span>Ich stimme der Datenschutzerklärung zu.</div>
      <span className="submit" style={f >= 497 ? { filter: 'brightness(.88)' } : undefined}>Bewerbung absenden</span>
    </>
  );
};

const Thanks = () => (
  <div style={{ paddingTop: 120 }}>
    <h2>Vielen Dank!</h2>
    <div className="sub">Deine Bewerbung ist bei Nordlicht Software eingegangen.</div>
  </div>
);

const Popup = ({ hot }: { hot: boolean }) => (
  <div className="popup">
    <div className="popup-head"><Logo height={20} /><span className="tgl">Active <i /></span></div>
    <div className="popup-body">
      <div className="pj">
        <b>Nordlicht Software GmbH</b><span>Frontend Developer (m/w/d)</span><span>Hamburg</span>
        <div className="st"><span style={{ color: 'var(--text-3)' }}>Not tracked yet</span></div>
      </div>
      <div className="ready">
        <div><i className="dot on" /><span className="l">Form</span><span>8 of 9 fields ready to fill</span></div>
        <div><i className="dot on" /><span className="l">Resume</span><span>lena-schroeder-cv.pdf</span></div>
        <div><i className="dot on" /><span className="l">ATS fit</span><span>82 · 9 matched, 2 missing</span></div>
      </div>
      <div className="btn primary" style={hot ? { filter: 'brightness(1.12)', transform: 'scale(.985)' } : undefined}>Fill this form <kbd>Alt+Shift+F</kbd></div>
      <div className="btn">Open field panel</div>
      <div className="pair"><div className="btn">Mark as applied</div><div className="btn">Save for later</div></div>
    </div>
    <div className="popup-foot"><span>3 sent this week</span><span>Open jobs board</span></div>
  </div>
);

const Panel = ({ f }: { f: number }) => (
  <div className="panel">
    <h5>Last fill</h5>
    <div className="sum">7 filled, 1 to answer, 1 left alone</div>
    {PANEL.map(([a, b, s], i) => (
      <In key={a} at={262 + i * 4} dur={8} dy={4} style={undefined}>
        <div className="prow"><i className={`tick ${s === 'need' ? 'need' : s === 'kept' ? 'kept' : ''}`} /><span>{a}</span><span className="s" style={s === 'need' ? ({ color: 'var(--attention)' } as CSSProperties) : undefined}>{b}</span></div>
      </In>
    ))}
    {f >= 0 && null}
  </div>
);

const Sent = () => (
  <div className="toast">
    <i style={{ width: 22, height: 22 }}><Mark /></i>
    <span style={{ whiteSpace: 'nowrap' }}><b>Sent.</b> Added to your board as <span className="a">Applied</span>.</span>
  </div>
);
