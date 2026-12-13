// @vitest-environment node
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractResumeText } from '../src/lib/resume-text';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const file = (name: string, type: string, bytes: Buffer | string) => ({
  name,
  type,
  dataUrl: `data:${type};base64,${Buffer.from(bytes).toString('base64')}`,
});

/** A real ZIP: local headers, central directory, end record. */
function zip(entries: [string, string][], compress = true): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const raw = Buffer.from(content);
    const data = compress ? deflateRawSync(raw) : raw;
    const fields = Buffer.alloc(22);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(compress ? 8 : 0, 4);
    fields.writeUInt32LE(crc32(raw), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(raw.length, 18);
    const lengths = Buffer.alloc(4);
    lengths.writeUInt16LE(name.length, 0);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), fields, lengths, Buffer.from(name), data]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), fields, lengths, rest, Buffer.from(name)]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const DOCUMENT = [
  '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>',
  '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Jörg Müller</w:t></w:r></w:p>',
  '<w:p><w:r><w:t xml:space="preserve">Research &amp; Development </w:t></w:r><w:r><w:t>&lt;C++&gt; &#8364; &#x41;</w:t></w:r></w:p>',
  '<w:p><w:r><w:instrText>HYPERLINK "https://hidden.example"</w:instrText><w:t>Type</w:t></w:r><w:r><w:t>Script</w:t><w:br/><w:t>Docker</w:t><w:tab/><w:t>AWS</w:t></w:r></w:p>',
  '</w:body></w:document>',
].join('');

/** One content stream in a minimal PDF. */
function pdf(content: string | Buffer, { flate = false, length = true } = {}): Buffer {
  const data = flate ? deflateSync(content) : Buffer.from(content);
  const dict = `<< ${length ? `/Length ${data.length} ` : ''}${flate ? '/Filter /FlateDecode ' : ''}>>`;
  return Buffer.concat([
    Buffer.from(`%PDF-1.7\n1 0 obj\n${dict}\nstream\n`),
    data,
    Buffer.from('\r\nendstream\nendobj\ntrailer\n<< >>\n%%EOF\n'),
  ]);
}

const PAGE = [
  'BT /F1 12 Tf 72 720 Td (Senior Software Engineer) Tj',
  '0 -14 Td [(Type) 20 (Script) -300 (and) -300 (React)] TJ',
  "T* (Ran \\(many\\) services \\101WS) Tj (Z\\374rich Kubernetes) '",
  '1 0 0 1 72 600 Tm <446F636B6572> Tj ET',
].join('\n');

const PAGE_TEXT = 'Senior Software Engineer\nTypeScript and React\nRan (many) services AWS\nZürich Kubernetes\nDocker';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

describe('plain text', () => {
  it('decodes UTF-8 from a data URL and from a File', async () => {
    const text = 'Jörg Müller\nTypeScript, C#, .NET';
    await expect(extractResumeText(file('cv.txt', 'text/plain', text))).resolves.toEqual({ text, method: 'plain' });
    await expect(extractResumeText(new File([text], 'cv.txt'))).resolves.toEqual({ text, method: 'plain' });
    await expect(extractResumeText(new Blob([text], { type: 'text/plain' }))).resolves.toEqual({ text, method: 'plain' });
  });

  it('trusts the extension over the application/pdf type given to a file without one', async () => {
    await expect(extractResumeText(file('cv.txt', 'application/pdf', 'Python developer'))).resolves.toMatchObject({ method: 'plain' });
  });

  it('warns about an empty file', async () => {
    await expect(extractResumeText(file('cv.txt', 'text/plain', '  '))).resolves.toMatchObject({ text: '', warning: expect.stringContaining('Paste') });
  });
});

describe('docx', () => {
  const expected = 'Jörg Müller\nResearch & Development <C++> € A\nTypeScript\nDocker AWS';

  it.each([
    ['deflated', true],
    ['stored', false],
  ])('reads paragraphs, breaks and entities from a %s document', async (_, compress) => {
    const bytes = zip([['[Content_Types].xml', '<Types/>'], ['word/document.xml', DOCUMENT]], compress);
    await expect(extractResumeText(file('cv.docx', DOCX, bytes))).resolves.toEqual({ text: expected, method: 'docx' });
  });

  it('warns for a truncated archive, a ZIP without a document, and no decompressor', async () => {
    const warn = quiet();
    const good = zip([['word/document.xml', DOCUMENT]]);
    const failed = { text: '', method: 'docx', warning: expect.stringContaining('Paste') };
    for (const bytes of [good.subarray(0, 40), zip([['other.xml', '<a/>']]), Buffer.from('not a zip')]) {
      await expect(extractResumeText(file('cv.docx', DOCX, bytes))).resolves.toEqual(failed);
    }
    vi.stubGlobal('DecompressionStream', undefined);
    await expect(extractResumeText(file('cv.docx', DOCX, good))).resolves.toEqual(failed);
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('warns instead of throwing on damaged compressed data', async () => {
    quiet();
    const bytes = zip([['word/document.xml', DOCUMENT]]);
    bytes.fill(0xff, 30 + 'word/document.xml'.length, 60);
    await expect(extractResumeText(file('cv.docx', DOCX, bytes))).resolves.toMatchObject({ text: '' });
  });
});

describe('pdf', () => {
  it.each([
    ['uncompressed', {}],
    ['FlateDecode', { flate: true }],
    ['FlateDecode without /Length', { flate: true, length: false }],
  ])('reads Tj, TJ, escapes and hex strings from a %s stream', async (_, options) => {
    await expect(extractResumeText(file('cv.pdf', 'application/pdf', pdf(PAGE, options)))).resolves.toEqual({ text: PAGE_TEXT, method: 'pdf' });
  });

  it('warns for a scanned page with no text', async () => {
    const scanned = pdf('q 595 0 0 842 0 0 cm /Im1 Do Q', { flate: true });
    await expect(extractResumeText(file('scan.pdf', 'application/pdf', scanned))).resolves.toEqual({
      text: '',
      method: 'pdf',
      warning: expect.stringContaining('Paste your resume text'),
    });
  });

  it('warns for glyph codes it cannot map instead of returning noise', async () => {
    const glyphs = `BT /F1 12 Tf ${'<002B0048004F004F0052> Tj '.repeat(20)}ET`;
    await expect(extractResumeText(file('cid.pdf', 'application/pdf', pdf(glyphs)))).resolves.toMatchObject({
      text: '',
      warning: expect.stringContaining('little readable text'),
    });
  });

  it('warns for symbol soup from a custom encoding', async () => {
    const soup = `BT (${'$%&!#?*@^~'.repeat(10)}) Tj ET`;
    await expect(extractResumeText(file('cv.pdf', 'application/pdf', pdf(soup)))).resolves.toMatchObject({ text: '', method: 'pdf' });
  });

  it('keeps short text but warns, and survives an unterminated string', async () => {
    await expect(extractResumeText(file('cv.pdf', 'application/pdf', pdf('BT (Jane Doe) Tj (open')))).resolves.toMatchObject({
      text: 'Jane Doe',
      warning: expect.any(String),
    });
  });

  it('warns for a broken compressed stream and for a file that is not a PDF', async () => {
    quiet();
    const broken = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot zlib\nendstream\nendobj');
    for (const bytes of [broken, Buffer.from('hello'), Buffer.from('%PDF-1.7\n1 0 obj\nstream\nunterminated')]) {
      await expect(extractResumeText(file('cv.pdf', 'application/pdf', bytes))).resolves.toMatchObject({ text: '', method: 'pdf', warning: expect.any(String) });
    }
  });
});

describe('unreadable input', () => {
  it.each(['not a data url', 'data:application/pdf;base64,@@@@', 'data:text/plain,not%20base64'])('never rejects for %s', async (dataUrl) => {
    quiet();
    const name = dataUrl.includes('pdf') ? 'cv.pdf' : 'cv.txt';
    await expect(extractResumeText({ name, type: '', dataUrl })).resolves.toMatchObject({ text: '', warning: expect.stringContaining('Paste') });
  });

  it('names legacy .doc and images as unsupported', async () => {
    for (const [name, type] of [['cv.doc', 'application/msword'], ['cv.png', 'image/png']] as const) {
      await expect(extractResumeText(file(name, type, 'x'))).resolves.toMatchObject({ text: '', method: 'unsupported' });
    }
  });
});
