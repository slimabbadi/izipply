import { viewer } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { deskClient, DeskProblem, type DeskDocument, type DeskTrouble } from '@/lib/prolife/desk';
import { deskConfig } from '@/lib/prolife/desk-config';

const PRIVATE = {
  'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
};
const refuse = (error: string, status: number, kind: DeskTrouble) => Response.json({ error, kind }, { status, headers: PRIVATE });
const STATUS = { away: 503, unknown: 502, refused: 502, gone: 404, broken: 502 } satisfies Record<DeskTrouble, number>;

type Desk = ReturnType<typeof deskClient>;

/** The only addresses there are. Each is rebuilt from numbers, so nothing the browser sends reaches the desk as a path. */
function reader(path: string): ((desk: Desk) => Promise<Response>) | null {
  const json = async (value: Promise<unknown>) => Response.json(await value, { headers: PRIVATE });
  if (path === 'queue') return (desk) => json(desk.queue());
  if (path === 'memory') return (desk) => json(desk.memory());
  if (path === 'decisions') return (desk) => json(desk.decisions());
  if (path === 'review') return (desk) => json(desk.review());
  const [, kind, number, page, dark] = /^(job|clean|changes|attachment\d)\/([1-9]\d{0,9})(?:\/(\d{1,3})(\/dark)?)?$/.exec(path) ?? [];
  if (!kind) return null;
  const job = Number(number);
  if (kind === 'job') return page === undefined ? (desk) => json(desk.job(job)) : null;
  const document: DeskDocument = kind === 'clean' || kind === 'changes' ? { kind } : { kind: 'attachment', index: Number(kind.at(-1)) };
  if (page === undefined) {
    return async (desk) => new Response(new Uint8Array(await desk.pdf(document, job)), {
      headers: { ...PRIVATE, 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${kind}-${job}.pdf"` },
    });
  }
  return async (desk) => {
    const image = await desk.page(document, job, Number(page), !!dark);
    return image
      ? new Response(new Uint8Array(image), { headers: { ...PRIVATE, 'content-type': 'image/png' } })
      : new Response(null, { status: 204, headers: PRIVATE });
  };
}

/** Reads from the review desk on the owner's computer, for the signed-in owner only. Nothing is kept. */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  if (isDemoMode()) return demoBlockedResponse();
  if ((await viewer()) !== 'owner') return refuse('Sign in to open the review desk.', 401, 'refused');
  const config = deskConfig();
  if (!config) return refuse('The review desk isn’t connected on this server.', 404, 'gone');
  const read = reader((await params).path.join('/'));
  if (!read) return refuse('There is nothing at this address.', 404, 'gone');
  try {
    return await read(deskClient(config, request.signal));
  } catch (error) {
    if (error instanceof DeskProblem) return refuse(error.shown, STATUS[error.kind], error.kind);
    // The page stopped waiting: nobody reads this answer, and it is not worth an error report.
    if (request.signal.aborted) return refuse('Cancelled.', 499, 'away');
    throw error;
  }
}
