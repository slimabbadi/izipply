import { z } from 'zod';

const LATEST = 'https://api.github.com/repos/slimabbadi/izipply/releases/latest';
const answer = z.object({ tag_name: z.string().regex(/^v\d+\.\d+\.\d+$/) });

/** The newest published release, such as v0.9.31. Public data: the request carries nothing about the owner. */
export async function latestRelease(signal?: AbortSignal): Promise<string> {
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch(LATEST, {
    cache: 'no-store',
    headers: { accept: 'application/vnd.github+json' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return answer.parse(await response.json()).tag_name;
}
