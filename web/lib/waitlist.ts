import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from './db';
import { appSettings, cloudAccounts, waitlistSignups, WAITLIST_LOCALES } from './db/schema';
import { createRateLimiter } from './rate-limit';

export { WAITLIST_LOCALES };
export type { WaitlistLocale } from './db/schema';

/** Change this when the data notice on the page changes, so each sign-up records what was agreed. */
export const CONSENT_VERSION = '2026-12-11';

export type WaitlistState =
  | { status: 'idle' }
  | { status: 'done' }
  | { status: 'error'; code: 'email' | 'consent' | 'rate' | 'failed'; email: string; consent: boolean };

export const waitlistInput = z.object({
  // Unicode addresses (umlauts) are valid for German users, so the default ASCII pattern is too strict.
  // NFC makes composed and decomposed umlauts one address; control and invisible characters are refused,
  // so they can't sneak a second entry past the unique index; the domain needs a dot.
  email: z.string().trim().normalize('NFC').toLowerCase().max(254)
    .pipe(z.email({ pattern: /^[^\s@"\p{C}]{1,64}@(?=[^@]{1,255}$)[^\s@\p{C}]+\.[^\s@\p{C}]*[^\s@\p{C}.]$/u })),
  locale: z.enum(WAITLIST_LOCALES),
  consent: z.literal(true),
});

/** Five tries per address in ten minutes, across at most 5,000 addresses at a time. */
export const signupLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60 * 1000, maxKeys: 5000 });

/** Adds the address once. An address already on the list is left as it is, and nothing tells the caller. */
export async function joinWaitlist(db: Db, input: z.infer<typeof waitlistInput>): Promise<void> {
  await db
    .insert(waitlistSignups)
    .values({ email: input.email, locale: input.locale, consentVersion: CONSENT_VERSION })
    .onConflictDoNothing({ target: waitlistSignups.email });
}

/** The caller supplies claims from the verified Google sign-in, never browser form fields. */
export async function resolveCloudAccount(db: Db, google: { sub: string; email: string; emailVerified: boolean }): Promise<string | null> {
  const address = waitlistInput.shape.email.safeParse(google.email);
  if (google.emailVerified !== true || !address.success || !google.sub.trim()) return null;
  return db.transaction(async (tx) => {
    const [invite] = await tx.select({ id: waitlistSignups.id }).from(waitlistSignups)
      .where(and(eq(waitlistSignups.email, address.data), isNotNull(waitlistSignups.invitedAt))).for('share');
    if (!invite) return null;
    const identity = { invitationId: invite.id, googleSubject: google.sub };
    const [created] = await tx.insert(cloudAccounts).values(identity).onConflictDoNothing().returning({ id: cloudAccounts.id });
    if (created) {
      await tx.execute(sql`select set_config('app.user_id', ${created.id}, true)`);
      await tx.insert(appSettings).values({ id: 'app' });
      return created.id;
    }
    const [existing] = await tx.select({ id: cloudAccounts.id }).from(cloudAccounts)
      .where(and(eq(cloudAccounts.invitationId, invite.id), eq(cloudAccounts.googleSubject, google.sub)));
    return existing?.id ?? null;
  });
}

export async function activeCloudAccount(db: Db, id: string, email: string): Promise<string | null> {
  const address = waitlistInput.shape.email.safeParse(email);
  if (!address.success || !z.uuidv4().safeParse(id).success) return null;
  const [account] = await db.select({ id: cloudAccounts.id }).from(cloudAccounts)
    .innerJoin(waitlistSignups, eq(cloudAccounts.invitationId, waitlistSignups.id))
    .where(and(eq(cloudAccounts.id, id), eq(waitlistSignups.email, address.data), isNotNull(waitlistSignups.invitedAt)));
  return account?.id ?? null;
}
