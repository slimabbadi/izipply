import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTION_CONNECTED, CONNECTION_NEVER, CONNECTION_OFF, CONNECTION_UNREACHABLE,
  NAV_ADD_JOB, NAV_ANALYTICS, NAV_ANSWERS, NAV_CALENDAR, NAV_GROUP_DAILY, NAV_GROUP_REVIEW, NAV_GROUP_TOOLS, NAV_GROUP_WORKSPACE,
  NAV_HOME, NAV_JOBS, NAV_PROFILE, NAV_SETTINGS, NAV_TOOLS, RESUME_FIT, STAGES, STATUS_LABEL,
} from '../src/lib/vocab';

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

/** Blank out comments while keeping line numbers, so a comment can't trip the retired-name scan. */
function stripComments(source: string): string {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  return withoutBlocks.replace(/(^|[^:\\])\/\/[^\n]*/g, (line, before: string) => before + ' '.repeat(line.length - before.length));
}

const read = (path: string) => stripComments(readFileSync(join(root, path), 'utf8'));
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

  it('ignores comments while scanning for retired names', () => {
    const source = '// ATS fit and Backup and settings\nconst url = "https://jobs.example";\n/* Applications */\nconst jobs = 1;';
    const stripped = stripComments(source);
    expect(stripped).not.toMatch(/ATS fit|Backup and settings|Applications/);
    expect(stripped).toContain('https://jobs.example');
    expect(stripped.split('\n')).toHaveLength(source.split('\n').length);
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
    expect(read('web/components/nav.tsx')).toContain('NAV_JOBS');
    expect(read('src/entrypoints/dashboard/App.tsx')).toContain('NAV_JOBS');
    const navs = ['web/components/nav.tsx', 'src/entrypoints/dashboard/App.tsx'].map((file) => join(root, file));
    expect(where(navs, /label: '(Home|Today|Jobs|Calendar|Add job|Analytics|Settings|Profile|Saved answers|Tools)'/)).toEqual([]);
    expect(where(navs, /label: '(Daily|Review|Workspace)'/)).toEqual([]);
    expect([NAV_HOME, NAV_JOBS, NAV_CALENDAR, NAV_ADD_JOB, NAV_ANALYTICS, NAV_SETTINGS, NAV_PROFILE, NAV_ANSWERS, NAV_TOOLS])
      .toEqual(['Home', 'Jobs', 'Calendar', 'Add job', 'Analytics', 'Settings', 'Profile', 'Saved answers', 'Tools']);
    expect([NAV_GROUP_DAILY, NAV_GROUP_REVIEW, NAV_GROUP_WORKSPACE, NAV_GROUP_TOOLS])
      .toEqual(['Daily', 'Review', 'Workspace', 'Tools']);
  });

  it('shows the resume fit under one name on both sides', () => {
    expect(RESUME_FIT).toBe('Resume fit');
    for (const file of ['web/components/job-ats-fit.tsx', 'src/entrypoints/sidepanel/SidePanelToday.tsx', 'src/entrypoints/dashboard/AppDrawer.tsx']) {
      expect(read(file)).toContain('RESUME_FIT');
    }
  });

  it('builds the server links from the shared labels', () => {
    const applications = read('src/entrypoints/dashboard/Applications.tsx');
    expect(applications).toContain('{OPEN_IN_IZIPPLY}');
    expect(applications).toContain('{OPEN_BOARD_IN_IZIPPLY}');
    expect(read('src/entrypoints/dashboard/AppDrawer.tsx')).toContain('{OPEN_IN_IZIPPLY}');
  });

  it('keeps the connection copy in the shared vocabulary module', () => {
    expect([CONNECTION_CONNECTED, CONNECTION_OFF, CONNECTION_UNREACHABLE, CONNECTION_NEVER])
      .toEqual(['Connected', 'Off', 'Can’t reach server', 'No browser connected yet']);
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
