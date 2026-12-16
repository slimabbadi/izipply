import { z } from 'zod';

/**
 * The largest timestamp a JavaScript Date can hold. The top of that range is 275,760 AD, which is
 * still inside Postgres's timestamp range (to 294,276 AD); from 1970 up, every value is storable.
 */
export const MAX_FILE_TIME = 8_640_000_000_000_000;

/** A timestamp a backup file may carry: a finite nonnegative number that both Date and Postgres can store. */
export const isFileTime = (ms: number) => Number.isFinite(ms) && ms >= 0 && ms <= MAX_FILE_TIME;

/** A timestamp in a file, kept as a number where the caller converts it only after validation. */
export const fileTimeNumber = z.number().refine(isFileTime, 'Use a valid timestamp.');

/** A timestamp in a file, turned into a Date only after it is known to fit. */
export const fileTime = fileTimeNumber.transform((ms) => new Date(ms));
