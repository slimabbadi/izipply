import { AbsoluteFill, Composition, Series } from 'remotion';
import { CaptureCtx } from './kit';
import './theme.css';
import { Highlights } from './scenes/Board';
import { End } from './scenes/End';
import { Fill } from './scenes/Fill';
import { Hook } from './scenes/Hook';
import { Overview } from './scenes/Overview';
import { Replies } from './scenes/Replies';
import { Today } from './scenes/Today';
import { Track } from './scenes/Track';

/** Scene lengths in frames at 30 fps. Change a scene here and everything after it shifts. */
export const SCENES = { hook: 135, highlights: 360, fill: 570, track: 300, today: 270, replies: 540, overview: 300, end: 240 } as const;
export const TOTAL = Object.values(SCENES).reduce((a, b) => a + b, 0);

const Launch = () => (
  <AbsoluteFill className="film">
    <Series>
      <Series.Sequence durationInFrames={SCENES.hook}><Hook duration={SCENES.hook} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.highlights}><Highlights duration={SCENES.highlights} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.fill}><Fill duration={SCENES.fill} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.track}><Track duration={SCENES.track} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.today}><Today duration={SCENES.today} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.replies}><Replies duration={SCENES.replies} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.overview}><Overview duration={SCENES.overview} /></Series.Sequence>
      <Series.Sequence durationInFrames={SCENES.end}><End duration={SCENES.end} /></Series.Sequence>
    </Series>
  </AbsoluteFill>
);

/** Clean 1200×542 captures of each scene's UI, for other tools. Render with `remotion still cap-<name> --frame=N --scale=2`. */
const cap = (Scene: React.FC<{ duration: number }>, duration: number) => () => (
  <CaptureCtx.Provider value><AbsoluteFill style={{ background: '#000' }}><Scene duration={duration} /></AbsoluteFill></CaptureCtx.Provider>
);
const CAPTURES = { highlights: [Highlights, SCENES.highlights], fill: [Fill, SCENES.fill], track: [Track, SCENES.track], today: [Today, SCENES.today], replies: [Replies, SCENES.replies], overview: [Overview, SCENES.overview] } as const;

export const RemotionRoot = () => (
  <>
    <Composition id="Launch" component={Launch} durationInFrames={TOTAL} fps={30} width={1920} height={1080} />
    {Object.entries(CAPTURES).map(([name, [Scene, d]]) => (
      <Composition key={name} id={`cap-${name}`} component={cap(Scene, d)} durationInFrames={d} fps={30} width={1200} height={542} />
    ))}
  </>
);
