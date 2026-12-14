import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONNECTION_COPY, NAV, OPEN_BOARD_IN_IZIPPLY, OPEN_IN_IZIPPLY, RESUME_FIT, STAGES, STATUS_LABEL } from '../src/lib/vocab';

// Vitest runs from the repository root; `import.meta.url` is not a file URL under the jsdom pool.
const root = process.cwd();
const EXTENSIONS = /\.(?:ts|tsx|html)$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '(site)' ? [] : sources(path);
    return EXTENSIONS.test(entry.name) ? [path] : [];
  });
}
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const where = (files: string[], pattern: RegExp) => files.flatMap((file) =>
  read(file.slice(root.length + 1)).split('\n')
    .map((line, index) => (pattern.test(line) ? `${file.slice(root.length + 1)}:${index + 1}: ${line.trim()}` : ''))
    .filter(Boolean));

const extension = ['src'].flatMap((dir) => sources(join(root, dir)));
const web = ['web/app', 'web/components', 'web/lib'].flatMap((dir) => sources(join(root, dir)));

describe('one vocabulary for the web app and the extension', () => {
  it('scans both trees, so a mistyped path fails instead of scanning nothing', () => {
    expect(extension.length).toBeGreaterThan(30);
    expect(web.length).toBeGreaterThan(60);
  });

  it('keeps the old names out of what either side shows', () => {
    // "ATS" alone stays: it names the applicant tracking system a job came from.
    const retired = /ATS fit|Backup and settings/i;
    expect(where([...extension, ...web], retired)).toEqual([]);
  });

  it('calls the job list Jobs in the extension, not Applications', () => {
    // A label, heading or noun typed on its own; "applications you sent" in a sentence is still about sent applications.
    const oldList = /(['"`>])Applications(['"`<])|No applications yet|Search applications/;
    expect(where(extension, oldList)).toEqual([]);
    // The web app points at the extension's page by name too.
    expect(where([...extension, ...web], /open Applications/)).toEqual([]);
  });

  it('builds both navigations from the shared labels', () => {
    expect(read('web/components/nav.tsx')).toContain("from '@shared/vocab'");
    expect(read('src/entrypoints/dashboard/App.tsx')).toContain("from '@/lib/vocab'");
    const navs = ['web/components/nav.tsx', 'src/entrypoints/dashboard/App.tsx'].map((file) => join(root, file));
    expect(where(navs, /label: '(Today|Jobs|Add job|Analytics|Settings|Profile|Saved answers|Tools)'/)).toEqual([]);
    expect(NAV).toMatchObject({ jobs: 'Jobs', settings: 'Settings', addJob: 'Add job', today: 'Today' });
  });

  it('shows the resume fit under one name on both sides', () => {
    expect(RESUME_FIT).toBe('Resume fit');
    for (const file of ['web/components/job-ats-fit.tsx', 'src/entrypoints/popup/Popup.tsx', 'src/entrypoints/dashboard/AppDrawer.tsx']) {
      expect(read(file)).toContain('RESUME_FIT');
    }
  });

  it('words the links between the two sides the same', () => {
    expect([OPEN_IN_IZIPPLY, OPEN_BOARD_IN_IZIPPLY]).toEqual(['Open in izipply', 'Open board in izipply']);
  });

  it('keeps the connection copy in the shared vocabulary module', () => {
    expect(CONNECTION_COPY).toMatchObject({ connected: 'Connected', off: 'Off', unreachable: 'Can’t reach server' });
    expect(read('src/lib/connection-copy.ts')).toContain("from './vocab'");
  });

  it('draws both boards from the one list of stages', () => {
    expect(STAGES.map((stage) => stage.label)).toEqual(['To send', 'Applied', 'Interviewing', 'Offer', 'Rejected']);
    expect(read('web/components/board.tsx')).toContain("import { STAGES } from '@shared/stages'");
    expect(read('src/entrypoints/dashboard/Applications.tsx')).toContain("from '@/lib/vocab'");
    // Every status but Withdrawn sits in exactly one column; Withdrawn is the fold on both boards.
    const placed = STAGES.flatMap((stage) => stage.statuses);
    expect(new Set(placed).size).toBe(placed.length);
    expect(Object.keys(STATUS_LABEL).filter((status) => !placed.includes(status as never))).toEqual(['withdrawn']);
    expect(read('web/lib/stages.ts')).not.toContain('export const STAGES');
  });
});
