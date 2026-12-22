import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

const root = process.cwd();
const listing = readFileSync(join(root, 'docs/chrome-web-store.md'), 'utf8');

interface Manifest {
  description: string;
  permissions: string[];
  optional_permissions: string[];
  host_permissions: string[];
}
const manifest = (config.manifest as unknown as (env: { browser: string }) => Manifest)({ browser: 'chrome' });

/** Width and height from the PNG header. */
const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

describe('the Chrome Web Store listing', () => {
  it('justifies exactly the permissions the manifest asks for', () => {
    const table = listing.slice(listing.indexOf('### Permissions'), listing.indexOf('### Remote code'));
    const justified = [...table.matchAll(/^\| `([^`]+)`/gm)].map((row) => row[1]);
    expect(justified.sort()).toEqual(
      [...manifest.permissions, ...manifest.optional_permissions, ...manifest.host_permissions].sort(),
    );
  });

  it('quotes the manifest description, which fits the store’s 132 characters', () => {
    expect(manifest.description.length).toBeLessThanOrEqual(132);
    expect(listing).toContain(manifest.description);
  });

  it('links every image, each in a size the store accepts', () => {
    const files = readdirSync(join(root, 'docs/images/store'));
    expect(files.filter((name) => !name.startsWith('promo-'))).toHaveLength(5);
    expect(files.filter((name) => name.startsWith('promo-'))).toHaveLength(2);
    for (const name of files) {
      expect(listing).toContain(`(images/store/${name})`);
      const tile = /(\d+)x(\d+)\.png$/.exec(name);
      expect(size(readFileSync(join(root, 'docs/images/store', name))), name)
        .toEqual(tile ? [Number(tile[1]), Number(tile[2])] : [1280, 800]);
    }
  });
});
