import { AbsoluteFill } from 'remotion';
import { In, Logo, SceneFade } from '../kit';

export const Hook = ({ duration }: { duration: number }) => (
  <SceneFade duration={duration}>
    <AbsoluteFill style={{ alignItems: 'flex-start', justifyContent: 'center', padding: '0 160px' }}>
      <In at={0} dy={0} style={{ marginBottom: 56 }}><Logo height={54} /></In>
      <In at={6} dy={18}><div style={{ fontSize: 128, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1.02 }}>Fills the form.</div></In>
      <In at={36} dy={18}><div style={{ fontSize: 128, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1.02, color: 'var(--accent-text)' }}>You press send.</div></In>
      <In at={72} dy={14} style={{ marginTop: 40 }}>
        <div style={{ fontSize: 40, color: '#b9b8bd', maxWidth: 1250, lineHeight: 1.3 }}>
          The job-search companion for your browser. It fills applications, tracks every job and sorts your replies.
        </div>
      </In>
    </AbsoluteFill>
  </SceneFade>
);
