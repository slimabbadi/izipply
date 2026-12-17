// Run through scripts/demo-freeze-check.sh against a throwaway Postgres: opens three demo
// connections, waits to be paused and resumed, then checks three new queries succeed.
import { DemoPool } from '../lib/demo/pool';

const resume = new Promise<void>((resolve) => {
  process.once('SIGUSR2', () => resolve());
});
const pool = new DemoPool({ resolveVisitor: async () => 'visitor-freeze-0123456789' });
const go = async (label: string) => {
  const clients = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
  const results = await Promise.all(clients.map((c) => c.query<{ n: string }>('select count(*) n from jobs')));
  clients.forEach((c) => c.release());
  console.log(label, results.map((r) => r.rows[0]!.n).join(','));
};
const keepAlive = setInterval(() => {}, 1000);
(async () => {
  await go('before');
  await resume;
  clearInterval(keepAlive);
  await go('after thaw');
  await pool.end();
})().catch((error: unknown) => {
  console.log('FAILED', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
