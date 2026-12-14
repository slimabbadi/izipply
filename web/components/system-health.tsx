import { clockTime, shortDate } from '@/lib/dates';
import type { SystemHealth } from '@/lib/system-health';
import styles from './system-health.module.css';

function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function size(bytes: number): string {
  const megabytes = bytes / 1_048_576;
  return megabytes < 1024 ? `${megabytes.toFixed(1)} MB` : `${(megabytes / 1024).toFixed(2)} GB`;
}

function gmailStatus({ connected, watchExpiresAt, watchExpiringSoon }: SystemHealth['gmail'], now: Date) {
  if (!connected) return { tone: styles.attention, label: 'Gmail not connected' };
  if (!watchExpiresAt) return { tone: styles.attention, label: 'Not watching' };
  const when = `${shortDate(watchExpiresAt)} at ${clockTime(watchExpiresAt)}`;
  if (watchExpiresAt <= now) return { tone: styles.attention, label: `Expired ${when}` };
  if (watchExpiringSoon) return { tone: styles.attention, label: `Expires soon, ${when}` };
  return { tone: 's-offer', label: `Watching until ${when}` };
}

const monitor = (configured: boolean) =>
  configured ? { tone: 's-offer', label: 'Configured' } : { tone: styles.neutral, label: 'Not configured' };

function Figure({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div>
      <dt>{label}</dt>
      {value === null ? <dd className={styles.missing}>Unavailable</dd> : <dd className={styles.number}>{value}</dd>}
    </div>
  );
}

export function SystemHealthCard({ health, now = new Date() }: { health: SystemHealth; now?: Date }) {
  const { counts, gmail, monitoring } = health;
  const checks = [
    { name: 'Gmail watch', ...gmailStatus(gmail, now) },
    { name: 'Error reporting (Sentry)', ...monitor(monitoring.sentryConfigured) },
    { name: 'Worker heartbeat', ...monitor(monitoring.workerPingConfigured) },
  ];
  return (
    <section className="setting" aria-labelledby="health-h">
      <div className="setting-body">
        <h2 id="health-h">System health</h2>
        <dl className={styles.figures}>
          <Figure label="Release" value={health.version} />
          <Figure label="Web app uptime" value={uptime(health.uptimeSeconds)} />
          <Figure label="Postgres latency" value={`${health.dbLatencyMs} ms`} />
          <Figure label="Database size" value={health.dbBytes === null ? null : size(health.dbBytes)} />
          <Figure label="Live jobs" value={counts.liveJobs} />
          <Figure label="Pending replies" value={counts.pendingReplies} />
          <Figure label="Agent suggestions" value={counts.pendingProposals} />
        </dl>
        <ul className={styles.checks}>
          {checks.map((check) => (
            <li key={check.name}>
              <span>{check.name}</span>
              <span className={`status ${check.tone}`}>{check.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
