'use client';

import { useEffect, useState } from 'react';
import { launch } from '@shared/tasks';
import {
  checkDesktopNotifications, desktopNotificationsPermission, enableDesktopNotifications,
  isDesktopNotificationsOn, turnOffDesktopNotifications,
} from '@/lib/browser-notifications';
import styles from './desktop-notifications.module.css';

type Permission = NotificationPermission | 'unsupported';

/** The browser's desktop notifications, off until the owner turns them on here. */
export function DesktopNotifications() {
  const [permission, setPermission] = useState<Permission>('default');
  const [on, setOn] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const read = () => {
      setPermission(desktopNotificationsPermission());
      setOn(isDesktopNotificationsOn());
    };
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  function change(next: boolean) {
    setMessage('');
    if (!next) {
      turnOffDesktopNotifications();
      setOn(false);
      return;
    }
    // launch() runs the work synchronously up to the first wait, keeping the permission request inside the click.
    launch('asking for notification permission', async () => {
      const result = await enableDesktopNotifications();
      if (result === 'granted') {
        setPermission('granted');
        setOn(true);
        await checkDesktopNotifications();
        return;
      }
      if (result === 'unavailable') {
        setPermission('unsupported');
        setOn(false);
        setMessage('This browser can’t show desktop notifications.');
        return;
      }
      setPermission(result);
      setOn(false);
      setMessage(result === 'unsupported'
        ? 'This browser can’t show desktop notifications.'
        : result === 'denied'
          ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then turn this on again.'
          : 'Notifications weren’t allowed, so they stay off. Turn this on again to allow them.');
    });
  }

  const supported = permission !== 'unsupported';
  const blocked = permission === 'denied';
  const note = !supported
    ? 'This browser can’t show desktop notifications.'
    : blocked
      ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then turn this on again.'
      : message;

  return (
    <div className="setting-body">
      <h2 id="notifications-h">Notifications</h2>
      <p>
        Shows a notification when new job mail arrives while izipply is open in a tab and that tab is hidden. Leave
        this off if the extension already notifies you in this browser.
      </p>
      <label className={styles.switch}>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={!supported}
          onChange={(event) => change(event.target.checked)}
        />
        <span>Desktop notifications in this browser</span>
      </label>
      {note && <p className={styles.note} role="status">{note}</p>}
    </div>
  );
}
