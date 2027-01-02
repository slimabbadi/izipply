import globalSetup, { ensureExtensionBuild } from './global-setup';
import { shotRequest } from './shot-request';

/** Starts only what the page needs: the database and web build for a web app path, the extension build for its pages. */
export default async function shotSetup() {
  const { kind, extension } = shotRequest();
  if (kind === 'app') return globalSetup();
  if (extension) await ensureExtensionBuild();
  return undefined;
}
