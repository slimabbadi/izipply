'use client';

import { useEffect } from 'react';
import { ACCENT_KEY } from '@shared/accent';
import type { Accent } from '@shared/accent';
import { writeStorage } from '@shared/safe-storage';

/**
 * Keeps this browser's copy of the owner's accent current. The server's choice is what renders; the copy is what
 * the sign-in page and a visit before the owner has ever picked one fall back to.
 */
export function AccentCache({ accent }: { accent: Accent }) {
  useEffect(() => {
    // A full or blocked storage only loses the fallback, so there is nothing to tell the owner.
    writeStorage('local', ACCENT_KEY, accent);
  }, [accent]);
  return null;
}
