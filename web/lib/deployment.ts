export function deploymentMode() {
  const mode = process.env.DEPLOYMENT_MODE ?? 'self-hosted';
  if (mode !== 'self-hosted' && mode !== 'cloud') {
    throw new Error('DEPLOYMENT_MODE must be self-hosted or cloud.');
  }
  return mode;
}

export function assertSingleOwnerRuntime() {
  if (deploymentMode() === 'cloud') {
    throw new Error('Cloud is disabled until tenant isolation is available.');
  }
}

export function isVerifiedOwner(email: string, verified: boolean): boolean {
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  return deploymentMode() === 'self-hosted' && !!owner && verified && email.toLowerCase() === owner;
}
