import { z } from 'zod';
import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { prolifeConfig } from '@/lib/prolife/config';
import { prolifeReader, ProlifeProblem } from '@/lib/prolife/github';

const PRIVATE = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
const refuse = (message: string, status: number) => new Response(message, {
  status, headers: { ...PRIVATE, 'content-type': 'text/plain; charset=utf-8' },
});
const number = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number);

/** The exact résumé that was sent, for the signed-in owner only. Its bytes are checked and never stored. */
export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if ((await viewer()) !== 'owner') return refuse('Sign in to download this résumé.', 401);
  const config = prolifeConfig();
  if (!config) return refuse('ProLife isn’t connected on this server.', 404);
  const query = new URL(request.url).searchParams;
  const batch = number.safeParse(query.get('batch'));
  const issue = number.safeParse(query.get('issue'));
  if (!batch.success || !issue.success) return refuse('Choose an application.', 400);
  try {
    const bytes = await prolifeReader(config, request.signal).resume(batch.data, issue.data);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...PRIVATE,
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="resume-${issue.data}.pdf"`,
      },
    });
  } catch (error) {
    if (error instanceof ProlifeProblem) return refuse(`${error.shown} No file was downloaded.`, 502);
    throw error;
  }
}
