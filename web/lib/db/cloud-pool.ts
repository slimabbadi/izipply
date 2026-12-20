import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { z } from 'zod';

export const LOCAL_OWNER = '00000000-0000-0000-0000-000000000000';

const accountId = z.uuidv4();

/** Dedicated direct connections only. Every checkout, including a reused connection, must be scoped. */
export class CloudPool extends Pool {
  constructor(options: PoolConfig, private readonly resolveAccount: () => Promise<string | null>) {
    super(options);
    this.on('error', (error) => console.error('Cloud database connection failed', error.name));
  }

  private async acquire() {
    const id = accountId.parse(await this.resolveAccount());
    const client = await super.connect();
    try {
      const result = await client.query<{ isolated: boolean }>(
        `select set_config('app.user_id', $1, false),
                row_security_active('jobs') and row_security_active('emails') as isolated`, [id],
      );
      if (!result.rows[0]?.isolated) throw new Error('Cloud requires a restricted database role');
      return client;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }

  override connect(): Promise<PoolClient>;
  override connect(callback: (error: Error | undefined, client: PoolClient | undefined, done: (release?: boolean | Error) => void) => void): void;
  override connect(callback?: (error: Error | undefined, client: PoolClient | undefined, done: (release?: boolean | Error) => void) => void) {
    if (!callback) return this.acquire();
    this.acquire().then(
      (client) => {
        try {
          callback(undefined, client, client.release);
        } catch (error) {
          client.release(true);
          throw error;
        }
      },
      (error: unknown) => callback(error instanceof Error ? error : new Error('Cloud access denied'), undefined, () => {}),
    ).catch((error: unknown) => console.error('Cloud pool callback failed', error instanceof Error ? error.name : 'unknown'));
  }
}
