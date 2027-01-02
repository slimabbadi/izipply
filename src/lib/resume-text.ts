// Text from a stored resume, in the browser, with no dependencies (the dashboard bundle has a tight budget).
// It reads .txt, .docx and simple PDFs. PDFs whose fonts need a ToUnicode map (many Word, Docs and browser
// exports) and scans come back with a warning instead of guessed text.

export interface ResumeText {
  text: string;
  method: 'plain' | 'docx' | 'pdf' | 'unsupported';
  warning?: string;
}

export type ResumeSource = { name: string; type: string; dataUrl: string } | Blob;

const PASTE = 'Paste your resume text for the most accurate resume fit.';
const UNREADABLE = `Your resume file couldn't be read. ${PASTE}`;
const bad = () => new Error();
// Bounds a decompression bomb: no real resume comes close.
const MAX_INFLATED = 20_000_000;

export async function extractResumeText(file: ResumeSource): Promise<ResumeText> {
  const method = methodOf((file as { name?: string }).name ?? '', file.type);
  if (method === 'unsupported') return { text: '', method, warning: `Unsupported file. ${PASTE}` };
  try {
    const bytes = 'dataUrl' in file ? fromDataUrl(file.dataUrl) : new Uint8Array(await file.arrayBuffer());
    if (method === 'pdf') return await readPdf(bytes);
    const text = tidy(method === 'plain' ? utf8(bytes) : await readDocx(bytes));
    return text ? { text, method } : { text, method, warning: UNREADABLE };
  } catch (error) {
    console.warn(error);
    return { text: '', method, warning: UNREADABLE };
  }
}

/** The extension wins: a file saved without a MIME type is stored as application/pdf. */
function methodOf(name: string, type: string): ResumeText['method'] {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (extension === 'txt') return 'plain';
  if (extension === 'docx' || extension === 'pdf') return extension;
  if (extension === 'doc') return 'unsupported';
  if (type.startsWith('text/plain')) return 'plain';
  if (type.endsWith('wordprocessingml.document')) return 'docx';
  return type === 'application/pdf' ? 'pdf' : 'unsupported';
}

/** Stored files come from FileReader, so they are always base64. */
function fromDataUrl(url: string): Uint8Array<ArrayBuffer> {
  if (!/^data:[^,]*;base64,/.test(url)) throw bad();
  return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
}

const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const tidy = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function inflate(bytes: Uint8Array<ArrayBuffer>, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const read = async () => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      size += next.value.length;
      if (size > MAX_INFLATED) {
        await reader.cancel();
        throw bad();
      }
      chunks.push(next.value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  };
  // Both sides reject on bad data; Promise.all listens to both.
  const [out] = await Promise.all([read(), writer.write(bytes).then(() => writer.close())]);
  return out;
}

async function readDocx(zip: Uint8Array<ArrayBuffer>): Promise<string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // End of central directory: 22 bytes, followed by a comment of up to 65535.
  let end = zip.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw bad();
  let at = u32(end + 16);
  for (let left = u16(end + 10); left > 0 && u32(at) === 0x02014b50; left--) {
    const nameLength = u16(at + 28);
    if (utf8(zip.subarray(at + 46, at + 46 + nameLength)) === 'word/document.xml') {
      const method = u16(at + 10);
      const local = u32(at + 42);
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      const data = zip.slice(start, start + u32(at + 20));
      if (method !== 0 && method !== 8) throw bad();
      return wordText(utf8(method ? await inflate(data, 'deflate-raw') : data));
    }
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  throw bad();
}

/** Only text runs, so field codes and drawing offsets stay out. A tab with attributes is a tab stop, not a tab. */
function wordText(xml: string): string {
  let out = '';
  for (const [tag, run] of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g)) {
    out += run ?? (tag.startsWith('<w:tab') ? '\t' : '\n');
  }
  return out.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, name: string) => {
    if (name[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]!;
    const code = Number(name.replace('#x', '0x').replace('#', ''));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** One char per byte, so string offsets are byte offsets. */
function binary(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

async function readPdf(bytes: Uint8Array<ArrayBuffer>): Promise<ResumeText> {
  const pdf = binary(bytes);
  let text = '';
  let skipped = 0;
  let budget = MAX_INFLATED;
  const streams = /stream\r?\n/g;
  for (let match = streams.exec(pdf); match && budget > 0; match = streams.exec(pdf)) {
    if (pdf.slice(match.index - 3, match.index) === 'end') continue;
    const start = streams.lastIndex;
    const before = pdf.slice(Math.max(0, match.index - 2000), match.index);
    const dict = before.slice(before.lastIndexOf('obj'));
    let end = start + Number(/\/Length (\d+)(?!\d| +\d+ +R)/.exec(dict)?.[1] ?? NaN);
    if (!/^\s*endstream/.test(pdf.slice(end, end + 20))) {
      end = pdf.indexOf('endstream', start);
      if (end < 0) break;
      // The line break before "endstream" isn't data, and the inflater rejects trailing bytes.
      if (pdf[end - 1] === '\n') end--;
      if (pdf[end - 1] === '\r') end--;
    }
    streams.lastIndex = end;
    const filter = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict)?.[1];
    // Images and other encodings hold no text we can read.
    if (/\/Subtype\s*\/Image/.test(dict) || (filter && !/^\[?\s*\/FlateDecode\s*\]?$/.test(filter))) continue;
    let data = bytes.slice(start, end);
    if (filter) {
      try {
        data = await inflate(data, 'deflate');
      } catch (error) {
        // One broken stream, or no DecompressionStream, shouldn't lose the rest of the document.
        console.warn(error);
        continue;
      }
    }
    budget -= data.length;
    const content = binary(data);
    if (!/\bBT\b/.test(content)) continue;
    const page = pageText(content);
    text += `${page.text}\n`;
    skipped += page.skipped;
  }
  text = tidy(text);
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const garbled = letters < text.replace(/\s/g, '').length * 0.6 || skipped > letters;
  if (letters >= 40 && !garbled) return { text, method: 'pdf' };
  return {
    text: garbled ? '' : text,
    method: 'pdf',
    warning: `This PDF has little readable text. ${PASTE}`,
  };
}

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '', f: '' };

/** The literal string that opens at `from`, and the offset just past its closing parenthesis. */
function literal(source: string, from: number): [string, number] {
  let out = '';
  let depth = 1;
  let i = from + 1;
  for (; i < source.length; i++) {
    let c = source[i]!;
    if (c === '\\') {
      const octal = /^[0-7]{1,3}/.exec(source.slice(i + 1, i + 4))?.[0];
      if (octal) {
        out += String.fromCharCode(parseInt(octal, 8) & 255);
        i += octal.length;
        continue;
      }
      c = source[++i] ?? '';
      if (c !== '\r' && c !== '\n') out += ESCAPES[c] ?? c;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) break;
    out += c;
  }
  return [out, i + 1];
}

/** Null for two-byte glyph codes, which mean nothing without the font's ToUnicode map. */
function decodeString(raw: string): string | null {
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.length && bytes.length % 2 === 0 && bytes.every((b, i) => i % 2 === 1 || b === 0)) return null;
  return new TextDecoder('windows-1252').decode(bytes);
}

/** Text shown by Tj, TJ, ' and ". A change of baseline starts a new line; any other move is a space. */
function pageText(content: string): { text: string; skipped: number } {
  const token = /\(|<<|>>|<[0-9a-fA-F\s]*>|\[|\]|%[^\r\n]*|\/[^\s()<>[\]{}/%]*|[^\s()<>[\]{}/%]+/g;
  let text = '';
  let skipped = 0;
  let operands: (string | number)[] = [];
  let y = 0;
  let shownY = 0;
  let moved = false;
  const show = () => {
    if (moved && text) text += Math.abs(y - shownY) > 1 ? '\n' : ' ';
    moved = false;
    shownY = y;
    for (const item of operands) {
      if (typeof item === 'number') {
        // TJ offsets are thousandths of the font size; a wide one stands for a word space.
        if (item < -150) text += ' ';
        continue;
      }
      const decoded = decodeString(item);
      if (decoded === null) skipped += item.length / 2;
      else text += decoded;
    }
  };
  for (let match = token.exec(content); match; match = token.exec(content)) {
    const t = match[0];
    if (t === '(') {
      const [value, next] = literal(content, match.index);
      operands.push(value);
      token.lastIndex = next;
    } else if (t[0] === '<' && t !== '<<') {
      const hex = t.slice(1, -1).replace(/\s/g, '');
      operands.push((hex.match(/../g) ?? []).map((pair) => String.fromCharCode(parseInt(pair, 16))).join(''));
    } else if (/^[+-]?(\d+(?:\.\d*)?|\.\d+)$/.test(t)) {
      operands.push(Number(t));
    } else if (t !== '[' && t !== ']' && t[0] !== '/' && t[0] !== '%') {
      const last = Number(operands.at(-1) ?? 0);
      const quote = t === "'" || t === '"';
      // Where the baseline goes: these move it, T*, ' and " by one line.
      if (t === 'Td' || t === 'TD') y += last;
      else if (t === 'Tm') y = last;
      else if (t === 'T*' || quote) y -= 10;
      else if (t === 'BT') y = 0;
      else if (t === 'ID') {
        // Inline image data is binary.
        const skip = content.indexOf('EI', token.lastIndex);
        token.lastIndex = skip < 0 ? content.length : skip + 2;
      }
      if (/^(T[dDm*]|BT|'|")$/.test(t)) moved = true;
      if (quote) operands = operands.slice(-1);
      if (quote || t === 'Tj' || t === 'TJ') show();
      operands = [];
    }
  }
  return { text, skipped };
}
