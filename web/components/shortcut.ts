'use client';

import { useEffect } from 'react';
import { isTyping } from '@shared-ui/useSelection';

/** The sidebar's shortcuts: Ctrl or Cmd with B, and Alt with M. They take no key while the owner is typing. */
export function useShortcut(keys: 'mod+b' | 'alt+m', run: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.shiftKey || isTyping(event.target, event.isComposing)) return;
      const mod = event.ctrlKey || event.metaKey;
      // Alt+M types a character on a Mac keyboard, so that one goes by the key's place.
      const hit = keys === 'mod+b'
        ? mod && !event.altKey && event.key.toLowerCase() === 'b'
        : event.altKey && !mod && event.code === 'KeyM';
      if (!hit) return;
      event.preventDefault();
      run();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [keys, run]);
}
