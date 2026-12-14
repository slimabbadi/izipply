'use client';

import { ACCENT_KEY } from '@shared/accent';
import { writeStorage } from '@shared/safe-storage';
import { AccentPicker } from '@shared-ui/AccentPicker';
import { saveAccentAction } from '@/lib/actions';

export function AppearanceSettings() {
  return (
    <div className="setting-body">
      <h2 id="appearance-h">Appearance</h2>
      <p>Buttons, links and selections take this colour. It applies to the web app and to the extension while sync is on.</p>
      <AccentPicker
        save={async (accent) => {
          if (!(await saveAccentAction(accent))) throw new Error('The server did not store the accent colour.');
          // The fallback for the sign-in page. Losing it to blocked storage costs nothing the server doesn't hold.
          writeStorage('local', ACCENT_KEY, accent);
        }}
      />
    </div>
  );
}
