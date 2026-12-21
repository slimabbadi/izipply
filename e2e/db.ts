import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

interface PgClientLike {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[] }>;
  end(): Promise<void>;
}

interface PgPoolLike {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[] }>;
  end(): Promise<void>;
}

interface PgModule {
  Pool: new (config: { connectionString: string; max?: number }) => PgPoolLike;
  Client: new (config: { connectionString: string }) => PgClientLike & { connect(): Promise<void> };
}

const requireFromWeb = createRequire(new URL('../web/package.json', import.meta.url));
const { Pool, Client } = requireFromWeb('pg') as PgModule;

let cachedUrl: string | undefined;
let cachedPool: PgPoolLike | undefined;

function pool(): PgPoolLike {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error('E2E_DATABASE_URL is not set.');
  if (cachedPool && cachedUrl === url) return cachedPool;
  if (cachedPool) {
    const stale = cachedPool;
    cachedPool = undefined;
    stale.end().catch((error) => console.error('Failed to close stale E2E DB pool:', error));
  }
  cachedUrl = url;
  cachedPool = new Pool({ connectionString: url, max: 4 });
  return cachedPool;
}

export async function closeE2eDb(): Promise<void> {
  const active = cachedPool;
  cachedPool = undefined;
  cachedUrl = undefined;
  if (active) await active.end();
}

export async function withPgClient<T>(connectionString: string, fn: (client: PgClientLike) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function createDeviceToken(connectionString: string, name: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const hash = createHash('sha256').update(token).digest('hex');
  await withPgClient(connectionString, async (client) => {
    await client.query(
      'INSERT INTO device_tokens (id, hash, name, scope) VALUES ($1, $2, $3, $4)',
      [id, hash, name, 'sync'],
    );
  });
  return token;
}

export interface E2eMailRow {
  id: string;
  jobId?: string;
  subject: string;
  kind: string;
  state?: 'pending' | 'found' | 'accepted' | 'ignored';
  from?: string;
  excerpt?: string;
  receivedAt?: number;
  phrase?: string;
  wordsKind?: string | null;
  company?: string;
  role?: string;
}

export async function insertEmails(rows: E2eMailRow[], options: { notify?: boolean } = {}): Promise<void> {
  if (!rows.length) return;
  const db = pool();
  const now = Date.now();
  const values: unknown[] = [];
  const placeholders = rows.map((row, idx) => {
    const base = idx * 12;
    values.push(
      row.id,
      row.jobId ?? null,
      row.subject,
      row.kind,
      row.state ?? 'pending',
      row.from ?? 'Recruiter <jobs@example.com>',
      row.excerpt ?? 'Thank you for your application.',
      new Date(row.receivedAt ?? now),
      row.phrase ?? '',
      row.wordsKind ?? null,
      row.company ?? '',
      row.role ?? '',
    );
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12})`;
  });
  await db.query(
    `INSERT INTO emails (id, job_id, subject, kind, state, "from", excerpt, received_at, phrase, words_kind, company, role)
     VALUES ${placeholders.join(', ')}`,
    values,
  );
  if (options.notify) await db.query("SELECT pg_notify('jobfill_changed', '')");
}

export async function deleteEmails(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await pool().query('DELETE FROM emails WHERE id = ANY($1::text[])', [ids]);
}

export interface E2eGmailState {
  needsReauth?: boolean;
  problem?: string;
  lastSuccessAt?: number;
  lastRunAt?: number;
}

export async function setGmailAccount(state: E2eGmailState): Promise<void> {
  await pool().query(
    `INSERT INTO gmail_account (id, email, refresh_token, needs_reauth, problem, last_success_at, last_run_at)
     VALUES ('me', 'owner@example.com', 'e2e-not-decrypted', $1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET
       email = EXCLUDED.email,
       refresh_token = EXCLUDED.refresh_token,
       needs_reauth = EXCLUDED.needs_reauth,
       problem = EXCLUDED.problem,
       last_success_at = EXCLUDED.last_success_at,
       last_run_at = EXCLUDED.last_run_at`,
    [
      state.needsReauth ?? false,
      state.problem ?? '',
      state.lastSuccessAt === undefined ? null : new Date(state.lastSuccessAt),
      state.lastRunAt === undefined ? null : new Date(state.lastRunAt),
    ],
  );
}

export async function clearGmailAccount(): Promise<void> {
  await pool().query('DELETE FROM gmail_account');
}

const DEFAULT_HOME_WIDGETS = [
  ['replies', true],
  ['schedule', true],
  ['suggestions', true],
  ['found', true],
  ['waiting', true],
  ['calendar', false],
  ['events', false],
  ['board', false],
  ['analytics', false],
  ['efforts', false],
  ['gmail', false],
  ['trash', false],
] as const;

export async function setHomeWidgets(enabledIds: string[]): Promise<void> {
  const enabled = new Set(enabledIds);
  const layout = {
    widgets: DEFAULT_HOME_WIDGETS.map(([id, on]) => ({ id, on: on || enabled.has(id) })),
    range: 3,
  };
  await pool().query(
    `INSERT INTO app_settings (id, home_layout)
     VALUES ('app', $1::jsonb)
     ON CONFLICT (id) DO UPDATE SET home_layout = EXCLUDED.home_layout`,
    [JSON.stringify(layout)],
  );
}

export async function resetHomeWidgets(): Promise<void> {
  await pool().query(
    `INSERT INTO app_settings (id, home_layout)
     VALUES ('app', NULL)
     ON CONFLICT (id) DO UPDATE SET home_layout = NULL`,
  );
}

/** Soft-deletes jobs in one statement (setting deleted_at, trashed_at, updated_at and sync revision). */
export async function forgetJobs(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const now = new Date();
  const { rows } = await pool().query<{ id: string }>(
    `UPDATE jobs
     SET deleted_at = $2, trashed_at = $2, updated_at = $2, revision = nextval('job_sync_revision')
     WHERE id = ANY($1::text[]) AND deleted_at IS NULL AND purged_at IS NULL
     RETURNING id`,
    [ids, now],
  );
  return rows.map((row) => row.id);
}

export async function hideLiveJobs(): Promise<string[]> {
  const now = new Date();
  const { rows } = await pool().query<{ id: string }>(
    `UPDATE jobs
     SET deleted_at = $1, trashed_at = $1, updated_at = $1, revision = nextval('job_sync_revision')
     WHERE deleted_at IS NULL AND purged_at IS NULL
     RETURNING id`,
    [now],
  );
  return rows.map((row) => row.id);
}

export async function restoreHiddenJobs(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const now = new Date();
  await pool().query(
    `UPDATE jobs
     SET deleted_at = NULL, trashed_at = NULL, updated_at = $2, revision = nextval('job_sync_revision')
     WHERE id = ANY($1::text[]) AND deleted_at IS NOT NULL AND purged_at IS NULL`,
    [ids, now],
  );
}

export interface E2eProposalRow {
  kind: 'add' | 'delete';
  tokenName: string;
  reason?: string;
  company?: string;
  title?: string;
  status?: string;
  appliedAt?: number | null;
  jobId?: string;
}

export async function insertProposals(rows: E2eProposalRow[]): Promise<void> {
  const db = pool();
  for (const row of rows) {
    if (row.kind === 'add') {
      const payload = {
        job: {
          company: row.company ?? '',
          title: row.title ?? '',
          location: '',
          url: '',
          notes: '',
          appliedAt: row.appliedAt ? new Date(row.appliedAt).toISOString() : null,
        },
        status: row.status ?? 'saved',
        ...(row.reason ? { reason: row.reason } : {}),
      };
      await db.query(
        `INSERT INTO mcp_proposals (id, kind, payload, token_name)
         VALUES ($1, 'add', $2::jsonb, $3)`,
        [randomUUID(), JSON.stringify(payload), row.tokenName],
      );
    } else if (row.jobId) {
      const { rows: jobRows } = await db.query<{ revision: string; company: string; title: string }>(
        'SELECT revision, company, title FROM jobs WHERE id = $1',
        [row.jobId],
      );
      const job = jobRows[0];
      if (!job) continue;
      const payload = row.reason ? { reason: row.reason } : {};
      const snapshot = { company: job.company, title: job.title };
      await db.query(
        `INSERT INTO mcp_proposals (id, kind, job_id, expected_revision, payload, snapshot, token_name)
         VALUES ($1, 'delete', $2, $3, $4::jsonb, $5::jsonb, $6)`,
        [randomUUID(), row.jobId, Number(job.revision), JSON.stringify(payload), JSON.stringify(snapshot), row.tokenName],
      );
    }
  }
  await db.query("SELECT pg_notify('jobfill_changed', '')");
}

export async function deleteProposals(tokenNames: string[]): Promise<void> {
  if (!tokenNames.length) return;
  await pool().query('DELETE FROM mcp_proposals WHERE token_name = ANY($1::text[])', [tokenNames]);
}
