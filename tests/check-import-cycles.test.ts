// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkImportCycles, findImportCycles } from '../scripts/check-import-cycles.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const tempDirs: string[] = [];

const tsconfig = JSON.stringify({
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    baseUrl: '.',
    paths: { '@/*': ['./src/*'], '@shared/*': ['./shared/*'] },
  },
});

function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'izipply-cycles-'));
  tempDirs.push(dir);
  for (const [path, content] of Object.entries({ 'tsconfig.json': tsconfig, ...files })) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

const runtimeCycle = {
  'src/a.ts': "import { b } from '@shared/b';\nexport const a = () => b;\n",
  'shared/b.ts': "import { a } from '@/a';\nexport const b = () => a;\n",
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('check-import-cycles guard', () => {
  it('fails on a fixture pair that imports each other at runtime, resolving @/ and @shared/ aliases', async () => {
    const baseDir = makeFixture(runtimeCycle);
    const cycles = await findImportCycles({
      baseDir,
      dirs: ['src', 'shared'],
      tsconfig: 'tsconfig.json',
    });
    expect(cycles).toEqual(['shared/b.ts -> src/a.ts']);
  });

  it('passes on a pair that only imports types from each other', async () => {
    const baseDir = makeFixture({
      'src/a.ts': "import type { B } from './b';\nexport type A = B;\n",
      'src/b.ts': "import type { A } from './a';\nexport type B = A;\n",
    });
    const cycles = await findImportCycles({ baseDir, dirs: ['src'], tsconfig: 'tsconfig.json' });
    expect(cycles).toEqual([]);
  });

  it('ignores a type-only import back to a file that imports it as a value', async () => {
    const baseDir = makeFixture({
      'src/a.ts': "import { b } from './b';\nexport const a = () => b;\n",
      'src/b.ts': "import type { A } from './a';\nexport type B = A;\nexport const b = 1;\n",
    });
    const cycles = await findImportCycles({ baseDir, dirs: ['src'], tsconfig: 'tsconfig.json' });
    expect(cycles).toEqual([]);
  });

  it('ignores an inline type-only import', async () => {
    const baseDir = makeFixture({
      'src/a.ts': "import { b } from './b';\nexport const a = () => b;\n",
      'src/b.ts': "import { type A } from './a';\nexport type B = A;\nexport const b = 1;\n",
    });
    const cycles = await findImportCycles({ baseDir, dirs: ['src'], tsconfig: 'tsconfig.json' });
    expect(cycles).toEqual([]);
  });

  it('fails on a cycle formed by a value import even when the binding is unused', async () => {
    const baseDir = makeFixture({
      'src/a.ts': "import { b } from './b';\nexport const a = 1;\n",
      'src/b.ts': "import { a } from './a';\nexport const b = () => a;\n",
    });
    const cycles = await findImportCycles({ baseDir, dirs: ['src'], tsconfig: 'tsconfig.json' });
    expect(cycles).toEqual(['src/a.ts -> src/b.ts']);
  });

  it('allows a baselined cycle, fails on a new one, and asks to drop a stale baseline line', async () => {
    const baseDir = makeFixture(runtimeCycle);
    const baselineFile = join(baseDir, 'baseline.txt');
    const options = {
      repoRoot: baseDir,
      areas: [{ name: 'fixture', dirs: ['src', 'shared'], tsconfig: 'tsconfig.json' }],
      baselineFile,
    };

    writeFileSync(baselineFile, 'shared/b.ts -> src/a.ts\n');
    expect(await checkImportCycles(options)).toEqual({ cycles: ['shared/b.ts -> src/a.ts'], problems: [] });

    writeFileSync(baselineFile, 'src/other.ts -> src/other.ts\n');
    expect((await checkImportCycles(options)).problems).toEqual([
      expect.stringContaining('New circular import: shared/b.ts -> src/a.ts'),
      expect.stringContaining('Baseline cycle is gone'),
    ]);
  });

  it('passes on the current repository', async () => {
    expect(await checkImportCycles({ repoRoot })).toEqual({ cycles: [], problems: [] });
  }, 30_000);
});
