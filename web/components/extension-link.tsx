'use client';

import Link from 'next/link';
import { createContext, useContext } from 'react';
import { CONNECT_PATH } from '@shared/vocab';

const Connected = createContext(true);

/** Set once by the app shell: whether any browser has synced yet. */
export const BrowserConnected = Connected.Provider;

/**
 * A passing mention of the extension. While no browser is connected it is the way to connect one; afterwards it is
 * plain text, because the owner already has it. `connectedText` and `className` let an onboarding action say it is
 * connected and style the link like a button without changing any other mention.
 */
export function ExtensionLink({ children, connectedText, className }: {
  children: React.ReactNode;
  connectedText?: React.ReactNode;
  className?: string;
}) {
  const connected = useContext(Connected);
  if (connected) return <>{connectedText ?? children}</>;
  return <Link href={CONNECT_PATH} className={className ?? 'ext-link'}>{children}</Link>;
}
