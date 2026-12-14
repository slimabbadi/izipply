'use client';

import { ACCENT_KEY } from '@shared/accent';
import { writeStorage } from '@shared/safe-storage';
import { AccentPicker } from '@shared-ui/AccentPicker';

export function AppearanceSettings() {
  return (
    <div className="setting-body">
      <h2 id="appearance-h">Appearance</h2>
      <p>Buttons, links and selections take this colour. It applies to this browser only.</p>
      <AccentPicker
        save={async (accent) => {
          if (!writeStorage('local', ACCENT_KEY, accent)) throw new Error('This browser’s storage is blocked or full.');
        }}
      />
    </div>
  );
}
