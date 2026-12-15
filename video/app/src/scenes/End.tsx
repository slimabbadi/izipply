import { AbsoluteFill } from 'remotion';
import { In, Logo, SceneFade } from '../kit';

/** Scene 8: why it is safe to try, then one call to action. */
const POINTS = [
  ['Your profile stays in your browser.', 'The extension works without a server or an account.'],
  ['It never submits for you.', 'You press send. izipply keeps track.'],
  ['Nothing changes until you accept.', 'Replies are suggestions, never decisions.'],
] as const;

export const End = ({ duration }: { duration: number }) => (
  <SceneFade duration={duration}>
    <AbsoluteFill style={{ padding: '0 160px', justifyContent: 'center' }}>
      <div style={{ display: 'grid', gap: 26 }}>
        {POINTS.map(([a, b], i) => (
          <In key={a} at={6 + i * 14} dur={14} dy={14}>
            <div style={{ fontSize: 66, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.05 }}>{a}</div>
            <div style={{ fontSize: 32, color: '#b9b8bd', marginTop: 6 }}>{b}</div>
          </In>
        ))}
      </div>
      <In at={120} dur={16} dy={14} style={{ marginTop: 70, display: 'flex', alignItems: 'center', gap: 36 }}>
        <Logo height={56} />
        <div style={{ fontSize: 34, color: 'var(--accent-text)', fontWeight: 600 }}>Free and open source.</div>
        <div style={{ fontSize: 30, color: '#b9b8bd' }}>github.com/slimabbadi/jobfill</div>
      </In>
    </AbsoluteFill>
  </SceneFade>
);
