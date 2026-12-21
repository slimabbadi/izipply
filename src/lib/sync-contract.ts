/**
 * The exact keys that cross the extension↔server sync boundary, pinned on purpose.
 *
 * PRODUCT.md ("What syncs") says what the owner's browser sends and
 * accepts. Changing a list here changes what leaves the browser, so it needs the owner's decision recorded in
 * PRODUCT.md in the same PR. The pr-guards workflow fails when this file, the sync protocol or the server's
 * sync endpoint change without PRODUCT.md. Never widen a list just to make a test pass: if a key is not here,
 * the code that sends it is the bug. Test data only: no shipped code imports this file.
 */
export const SYNC_JOB_KEYS = [
  'appliedAt', 'company', 'companyMeta', 'createdAt', 'history', 'id', 'location', 'notes', 'postingText', 'requirements',
  'source', 'status', 'tasks', 'title', 'undid', 'updatedAt', 'url', 'urlKey',
];
export const SYNC_COMPANY_META_KEYS = [
  'description', 'employmentType', 'industry', 'salary', 'size', 'website', 'workMode',
];
export const SYNC_HISTORY_KEYS = ['at', 'status', 'undated'];

/** What the extension sends to the server, by `kind`. */
export const SYNC_MUTATION_KEYS = {
  upsert: ['job', 'kind'],
  status: ['id', 'kind', 'status', 'updatedAt'],
  delete: ['id', 'kind', 'updatedAt'],
};

/** What the extension accepts from the server, by `kind`. */
export const SYNC_CHANGE_KEYS = {
  upsert: ['job', 'kind'],
  delete: ['id', 'kind'],
};

export const SYNC_PULL_KEYS = ['accent', 'changes', 'cursor', 'epoch', 'more'];

/** The accent theme: what the server answers with (and pulls carry), and what the extension sends when it picks. */
export const SYNC_ACCENT_KEYS = ['at', 'value'];
export const SYNC_ACCENT_MUTATION_KEYS = ['accent', 'kind', 'updatedAt'];
