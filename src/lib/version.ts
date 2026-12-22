export const REPO = 'https://github.com/slimabbadi/izipply';

/** The header the owner's server names its release in. */
export const VERSION_HEADER = 'x-izipply-version';

const parts = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(version)?.slice(1, 4).map(Number);

/**
 * The server's release when it is newer than this extension. An unpacked extension never updates itself, while a
 * server can, so the two drift apart unnoticed. Development builds don't name a release and never count.
 */
export function newerRelease(server: string | undefined, own: string): string | undefined {
  const [theirs, mine] = [parts(server ?? ''), parts(own)];
  if (!theirs || !mine) return undefined;
  const first = theirs.findIndex((part, i) => part !== mine[i]);
  return first >= 0 && theirs[first]! > mine[first]! ? theirs.join('.') : undefined;
}
