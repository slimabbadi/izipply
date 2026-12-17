import { revalidatePath } from 'next/cache';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { db } from '@/lib/db';
import { importBackupData } from '@/lib/import-backup';
import {
  IMPORT_FORMATS, IMPORT_FAILED, IMPORT_INVALID_JSON, IMPORT_NOT_BACKUP, IMPORT_TOO_LARGE, MAX_IMPORT_BYTES,
} from '@/lib/import-limits';
import { isLandingOnly } from '@/lib/site';

export const runtime = 'nodejs';

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

class ImportTooLarge extends Error {}

const fail = (status: number, message: string) => Response.json({ error: message }, { status, headers: HEADERS });

/** Matches the Origin check Next.js applies to Server Actions before running one. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  // Handcrafted requests carry no Origin and can't carry credentials the browser shares willingly.
  if (origin === null) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwarded || request.headers.get('host') || new URL(request.url).host;
  return originHost === host;
}

/** Reads the JSON body with a hard cap, stopping as soon as the limit is crossed. */
async function readBody(request: Request): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_IMPORT_BYTES) throw new ImportTooLarge();
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMPORT_BYTES) {
        await reader.cancel().catch((error) => console.error('Could not stop reading an oversized import:', error));
        throw new ImportTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * `POST /api/import`: Settings uploads a backup or export file here so a large file is not capped
 * by Next's Server Action body limit. Excluded from proxy.ts's body buffering; this route performs
 * the landing-only, owner, same-origin and size checks itself, validates everything before writing,
 * and commits jobs and calendar entries in one transaction.
 */
export async function POST(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if (isLandingOnly()) return new Response(null, { status: 404 });
  if ((await viewer()) !== 'owner') return fail(401, 'Sign in to import a backup.');
  if (!sameOrigin(request)) return fail(403, 'This request isn’t allowed.');
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return fail(415, 'Send the backup as JSON.');

  try {
    const text = await readBody(request);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return fail(400, IMPORT_INVALID_JSON);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail(400, IMPORT_NOT_BACKUP);
    const backup = parsed as Record<string, unknown>;
    if (typeof backup.format !== 'string' || !IMPORT_FORMATS.includes(backup.format as typeof IMPORT_FORMATS[number])) {
      return fail(400, IMPORT_NOT_BACKUP);
    }
    const result = await importBackupData(db, {
      applications: backup.applications ?? [],
      templates: backup.templates ?? undefined,
      calendarEntries: backup.calendarEntries,
      effortEntries: backup.effortEntries,
    });
    if (!result.ok) return fail(400, result.message);
    revalidatePath('/', 'layout');
    return Response.json({ message: result.message }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof ImportTooLarge) return fail(413, IMPORT_TOO_LARGE);
    console.error('Importing a backup failed:', error instanceof Error ? error.message : error);
    return fail(500, IMPORT_FAILED);
  }
}
