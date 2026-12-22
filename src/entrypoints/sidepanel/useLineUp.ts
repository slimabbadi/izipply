import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { sidePanelSide } from '@/lib/side-panel';
import { launch, logFailure } from '@/lib/tasks';

const KEY = 'panelLineUp';

/** Whether the owner wants the job list lined up with LinkedIn's, and which side of the window the panel is on. */
export function useLineUp() {
  const [wanted, setWanted] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>();

  useEffect(() => {
    let alive = true;
    browser.storage.local.get(KEY).then((stored) => { if (alive) setWanted(stored[KEY] === true); }).catch(logFailure('reading the line-up choice'));
    // Chrome doesn't say when the panel changes sides, so this asks again whenever the owner comes back to it.
    const look = () => { sidePanelSide().then((next) => { if (alive) setSide(next); }).catch(logFailure('finding the panel’s side')); };
    look();
    window.addEventListener('resize', look);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    document.addEventListener('pointerenter', look);
    return () => {
      alive = false;
      window.removeEventListener('resize', look);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
      document.removeEventListener('pointerenter', look);
    };
  }, []);

  const choose = useCallback((on: boolean) => {
    setWanted(on);
    launch('saving the line-up choice', () => browser.storage.local.set({ [KEY]: on }));
  }, []);
  return { wanted, side, choose };
}
