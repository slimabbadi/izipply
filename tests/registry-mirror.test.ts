import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// GitHub's shared runners hit Docker Hub's anonymous pull limit ("toomanyrequests"), which failed CI and the
// v0.9.0 release. Images CI pulls come from mirror.gcr.io instead; these checks keep new pulls off Docker Hub.
const MIRROR = 'mirror.gcr.io/';
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/** `FROM` images that are neither an earlier stage nor on a registry host. */
export function dockerHubBases(dockerfile: string): string[] {
  const stages = new Set<string>();
  const bad: string[] = [];
  for (const line of dockerfile.split('\n')) {
    const match = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (!match) continue;
    const [, image = '', stage] = match;
    if (!stages.has(image) && !image.startsWith(MIRROR) && !/^[\w.-]+\.[\w.-]+\//.test(image)) bad.push(image);
    if (stage) stages.add(stage);
  }
  return bad;
}

/** setup-buildx steps that would pull buildkit from Docker Hub. */
export function unmirroredBuildx(workflow: string): number {
  const lines = workflow.split('\n');
  return lines.filter((line, index) => line.includes('docker/setup-buildx-action')
    && !lines.slice(index + 1, index + 4).some((next) => next.includes(`driver-opts: image=${MIRROR}`))).length;
}

/** Bare `postgres:` image names in code that CI runs with `docker run`. */
export const barePostgres = (source: string) => (source.match(/(?<![\w./-])postgres:\d[\w.-]*/g) ?? []);

describe('CI pulls images from a mirror, not Docker Hub', () => {
  it('builds from mirrored base images', () => {
    expect(dockerHubBases(read('Dockerfile'))).toEqual([]);
  });

  it('points every buildx setup at the mirrored buildkit image', () => {
    for (const file of readdirSync(join(process.cwd(), '.github/workflows'))) {
      expect(unmirroredBuildx(read(`.github/workflows/${file}`)), file).toBe(0);
    }
  });

  it('starts test databases from the mirrored postgres image', () => {
    for (const file of ['e2e/global-setup.ts', 'deploy/tests/pi-readonly-role.test.sh']) {
      expect(barePostgres(read(file).replace(/^#.*$/gm, '')), file).toEqual([]);
    }
  });

  it('reports the patterns it guards against', () => {
    expect(dockerHubBases('FROM node:26 AS base\nFROM base AS web\nFROM ghcr.io/x/y:1')).toEqual(['node:26']);
    expect(unmirroredBuildx('      - uses: docker/setup-buildx-action@v4\n      - name: next')).toBe(1);
    expect(barePostgres("'postgres:17-alpine'")).toEqual(['postgres:17-alpine']);
    expect(barePostgres("'mirror.gcr.io/library/postgres:17-alpine'")).toEqual([]);
  });
});
