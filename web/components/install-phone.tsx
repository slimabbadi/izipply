'use client';

import { useEffect, useState } from 'react';
import { launch } from '@shared/tasks';
import { Button, SETTING_ACTION } from '@/components/ui/button';

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const displayMode = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  const ios = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayMode || ios;
}

/**
 * Settings → System: how to install the web app from the phone's browser, with a real Install
 * button when the browser has offered its prompt. Hidden once it is already running standalone.
 */
export function InstallPhone() {
  const [standalone, setStandalone] = useState(false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    setStandalone(isStandalone());
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(display-mode: standalone)');
    const update = () => setStandalone(isStandalone());
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const onInstalled = () => {
      setPrompt(null);
      setStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (standalone) return null;

  const install = () => {
    if (!prompt) return;
    const current = prompt;
    setPrompt(null);
    launch('showing the install prompt', async () => {
      await current.prompt();
      await current.userChoice;
    });
  };

  return (
    <section className="setting" aria-labelledby="install-h">
      <div className="setting-body">
        <h2 id="install-h">Install on your phone</h2>
        <p>Add izipply to your home screen and it opens as its own app.</p>
        <p className="hint"><strong>Android:</strong> In Chrome, open the menu and choose Install app.</p>
        <p className="hint"><strong>iPhone:</strong> In Safari, tap Share, then Add to Home Screen.</p>
      </div>
      {prompt && (
        <div className="setting-foot">
          <Button variant="primary" className={SETTING_ACTION} onClick={install}>Install</Button>
        </div>
      )}
    </section>
  );
}
