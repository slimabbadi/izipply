'use client';

import Link from 'next/link';
import { createContext, useContext } from 'react';
import { CONNECT_PATH } from '@shared/connection-copy';

const Connected = createContext(true);

/** Set once by the app shell: whether any browser has synced yet. */
export const BrowserConnected = Connected.Provider;

/**
 * A passing mention of the extension. While no browser is connected it is the way to connect one; afterwards it is
 * plain text, because the owner already has it.
 */
export function ExtensionLink({ children }: { children: React.ReactNode }) {
  const connected = useContext(Connected);
  return connected ? <>{children}</> : <Link href={CONNECT_PATH} className="ext-link">{children}</Link>;
}
