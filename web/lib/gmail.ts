import { z } from 'zod';
import { stripUnprintable } from './unprintable';

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
}

const part: z.ZodType<GmailPart> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    filename: z.string().optional(),
    headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
    body: z.object({
      data: z.string().optional(),
      attachmentId: z.string().optional(),
      size: z.number().optional(),
    }).optional(),
    parts: z.array(part).optional(),
  }),
);

/** A message as Gmail's API returns it, with format=full. */
export const gmailMessage = z.object({
  id: z.string().min(1).max(200),
  internalDate: z.string().regex(/^\d+$/),
  payload: part,
});
export type GmailMessage = z.infer<typeof gmailMessage>;

export const header = (p: GmailPart, name: string) => p.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';

export function decode(p: GmailPart): string {
  const bytes = Buffer.from(p.body?.data ?? '', 'base64url');
  const charset = /charset="?([\w-]+)/i.exec(header(p, 'content-type'))?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function bodies(p: GmailPart, type: string): string[] {
  if (p.parts) return p.parts.flatMap((child) => bodies(child, type));
  return p.mimeType === type && !p.filename && p.body?.data ? [decode(p)] : [];
}

const NAMED: Record<string, string> = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß',
};

function entity(whole: string, code: string): string {
  if (!code.startsWith('#')) return NAMED[code] ?? whole;
  const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
  return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
}

/** Only the first 4,000 characters of text are kept, and real job mail stays far below this, styles included. */
const HTML_CHARS = 1_000_000;
const HEADER_CHARS = 1000;

const CLOSERS: Record<string, RegExp> = {
  // Browsers end a comment at "--!>" as well.
  '<!--': /--!?>/g,
  '<style': /<\/style>/gi,
  '<script': /<\/script>/gi,
  '<head': /<\/head>/gi,
};

/** Replaces comments, styles, scripts and the head with a space. Each closing tag is looked for from the front only once. */
function dropHidden(html: string): string {
  const opener = /<!--|<(?:style|script|head)\b/gi;
  const unclosed = new Set<string>();
  let out = '';
  let from = 0;
  for (let open = opener.exec(html); open; open = opener.exec(html)) {
    const name = open[0].toLowerCase();
    if (unclosed.has(name)) continue;
    const closer = CLOSERS[name];
    closer.lastIndex = opener.lastIndex;
    if (!closer.exec(html)) {
      unclosed.add(name);
      continue;
    }
    out += `${html.slice(from, open.index)} `;
    from = opener.lastIndex = closer.lastIndex;
  }
  return out + html.slice(from);
}

/** Replaces each tag with a space. A "<" that no ">" follows is text. */
function dropTags(html: string): string {
  let out = '';
  let from = 0;
  for (let open = html.indexOf('<'); open >= 0; open = html.indexOf('<', from)) {
    const end = html.indexOf('>', open + 1);
    if (end < 0) break;
    // "<>" holds no name, so it is text.
    out += html.slice(from, open) + (end === open + 1 ? '<>' : ' ');
    from = end + 1;
  }
  return out + html.slice(from);
}

/** One pass over the text per step, so the time grows with the size of the mail and not with its square. */
function htmlToText(html: string): string {
  return dropTags(dropHidden(html.slice(0, HTML_CHARS))).replace(/&(#x?[\da-f]+|\w+);/gi, entity);
}

/** A message with its text cleaned: whatever a stranger wrote, Postgres can store what this returns. */
export function readGmail(message: z.infer<typeof gmailMessage>) {
  const plain = bodies(message.payload, 'text/plain').join('\n').trim();
  return {
    id: message.id,
    // The address stands at the end of the header, so a long name loses its start.
    from: stripUnprintable(header(message.payload, 'from')).slice(-HEADER_CHARS),
    subject: stripUnprintable(header(message.payload, 'subject')).slice(0, HEADER_CHARS),
    text: stripUnprintable(plain || htmlToText(bodies(message.payload, 'text/html').join('\n'))),
    receivedAt: new Date(Number(message.internalDate)),
  };
}
