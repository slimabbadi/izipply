'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@shared-ui/icons';
import { NAV_SETTINGS, NAV_TRASH } from '@shared/vocab';
import { accountEmail, accountName, avatarUrl, initials, type AccountDetails } from '@/lib/account';

const PHONE_QUERY = '(max-width: 760px)';

/** Phone width from the browser; the server and first paint show the desktop row and CSS switches it. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

const menuItems = (menu: HTMLElement | null) =>
  menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((item) => !item.hasAttribute('disabled')) : [];

/**
 * The signed-in owner at the bottom of the sidebar (just the avatar in the phone brand bar). Its menu
 * opens above the row on desktop and below the bar on phones, where Trash is kept too.
 */
export function AccountMenu({ account, signOut }: { account: AccountDetails | null; signOut: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const phone = usePhone();
  const path = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pendingFocus = useRef<'first' | 'last' | null>(null);
  const triggerId = useId();
  const menuId = useId();

  const name = accountName(account);
  const email = accountEmail(account);
  const emailLine = account?.name.trim() ? email : '';
  const imageSrc = avatarUrl(account?.image);
  const initialText = account ? initials(account.name.trim() || account.email.trim()) : '';

  useEffect(() => {
    // A picture that failed before hydration never fires onError, so check it once mounted.
    const image = imageRef.current;
    if (imageSrc && image && image.complete && image.naturalWidth === 0) setFailedSrc(imageSrc);
  }, [imageSrc]);

  useEffect(() => {
    setOpen(false);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const events = ['pointerdown', 'mousedown', 'click'] as const;
    for (const event of events) document.addEventListener(event, onOutside);
    return () => {
      for (const event of events) document.removeEventListener(event, onOutside);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const where = pendingFocus.current;
    pendingFocus.current = null;
    if (!where) return;
    const items = menuItems(menuRef.current);
    const target = where === 'last' ? items[items.length - 1] : items[0];
    target?.focus();
  }, [open]);

  const closeWithFocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    pendingFocus.current = 'first';
    setOpen(true);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeWithFocus();
      return;
    }
    const triggerFocused = event.target === triggerRef.current;
    if (!open) {
      if (triggerFocused && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        pendingFocus.current = event.key === 'ArrowDown' ? 'first' : 'last';
        setOpen(true);
      }
      return;
    }
    const items = menuItems(menuRef.current);
    if (!items.length) return;
    if (triggerFocused && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      (event.key === 'ArrowDown' ? items[0] : items[items.length - 1])?.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown'
        ? (current < 0 ? 0 : (current + 1) % items.length)
        : (current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length);
      items[next]?.focus();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  return (
    <div className="account" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account: ${name}`}
        onClick={toggle}
      >
        <span className="account-avatar" aria-hidden="true">
          {imageSrc && failedSrc !== imageSrc ? (
            <img
              ref={imageRef}
              src={imageSrc}
              alt=""
              width={28}
              height={28}
              referrerPolicy="no-referrer"
              onError={() => setFailedSrc(imageSrc)}
            />
          ) : initialText ? (
            <span>{initialText}</span>
          ) : (
            <Icon name="user" />
          )}
        </span>
        <span className="who">
          <strong>{name}</strong>
          {emailLine && <span>{emailLine}</span>}
        </span>
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-labelledby={triggerId} className="account-menu">
          <div className="account-menu-head" role="presentation">
            <span className="who">
              <strong>{name}</strong>
              {emailLine && <span>{emailLine}</span>}
            </span>
          </div>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)}>
            {NAV_SETTINGS}
          </Link>
          {phone && (
            <Link
              role="menuitem"
              href="/trash"
              aria-current={path === '/trash' ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {NAV_TRASH}
            </Link>
          )}
          <form action={signOut} role="presentation" onSubmit={() => setOpen(false)}>
            <button type="submit" role="menuitem">Sign out</button>
          </form>
        </div>
      )}
    </div>
  );
}
