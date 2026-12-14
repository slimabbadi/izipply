import { cache } from 'react';
import { db } from './db';
import { lastBrowserSync } from './device-tokens';

/** The sidebar and the Settings header both show it; one read serves the whole request. */
export const browserSync = cache(() => lastBrowserSync(db));
