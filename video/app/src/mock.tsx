import type { CSSProperties, ReactNode } from 'react';
import { Browser, Logo } from './kit';

/** The owner's web app: sidebar plus main. `page` marks the current nav item. */
export const WebApp = ({ page, url, badge = 2, children }: { page: 'Today' | 'Jobs' | 'Analytics'; url: string; badge?: number; children: ReactNode }) => (
  <Browser url={url}>
    <div className="app">
      <div className="side">
        <Logo />
        {(['Today', 'Jobs', 'Analytics', 'Add job', 'Settings'] as const).map((n) => (
          <div key={n} className={`nav ${n === page ? 'cur' : ''}`}>
            {n}
            {n === 'Today' && badge > 0 && <span className="n tnum">{badge}</span>}
          </div>
        ))}
      </div>
      <div className="main">{children}</div>
    </div>
  </Browser>
);

export const DemoNote = ({ style }: { style?: CSSProperties }) => (
  <div style={{ position: 'absolute', right: 14, bottom: 8, fontSize: 11, color: 'var(--text-3)', ...style }}>Example data</div>
);

/** One company's coloured square in the job-site cards. */
export const CoLogo = ({ name, color }: { name: string; color: string }) => (
  <div className="co-logo" style={{ background: color }}>{name[0]}</div>
);
