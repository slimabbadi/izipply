import { useEffect, useState } from 'react';
import { launch, logFailure } from '@/lib/tasks';
import { settleConsent, watchConsent } from '@/lib/consent';

/** Whether the owner agreed on the welcome page; null until storage answers. */
export function useConsent(): boolean | null {
  const [agreed, setAgreed] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    let stop = () => {};
    launch('reading the consent', async () => {
      // Chrome can keep running the old background after a folder is replaced, so an old install is recognised here too.
      await settleConsent('open').catch(logFailure('keeping an earlier install on'));
      if (alive) stop = watchConsent(setAgreed);
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return agreed;
}
