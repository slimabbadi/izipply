import { signInSkipped } from '../auth';
import { isDemoMode } from '../demo/mode';

export interface ProlifeConfig {
  /** `owner/name` of the one private repository this server may read. */
  repository: string;
  token: string;
  /** GitHub accounts whose issues count. Anyone else's are refused. */
  authors: string[];
}

type Env = Record<string, string | undefined>;

/**
 * The connection, or null while it is off. It is off unless the server's own settings name a repository
 * and a token, and always off where the viewer is not a verified Google owner: the demo and the
 * development sign-in bypass both treat every visitor as the owner.
 */
export function prolifeConfig(env: Env = process.env): ProlifeConfig | null {
  if (isDemoMode(env) || signInSkipped(env)) return null;
  const repository = env.PROLIFE_REPOSITORY?.trim() ?? '';
  const token = env.PROLIFE_GITHUB_TOKEN?.trim() ?? '';
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository)) return null;
  const named = (env.PROLIFE_AUTHORS ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  return { repository, token, authors: named.length ? named : [repository.split('/')[0]!] };
}
