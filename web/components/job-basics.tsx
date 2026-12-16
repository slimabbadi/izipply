import Link from 'next/link';
import { STATUS_LABEL, type Status } from '@shared/types';

export interface JobBasicsProps {
  company: string;
  title: string;
  status?: Status | null;
  /** Closed as no response: the neutral chip replaces the applied one. */
  noResponse?: boolean;
  /** Already worded on the server: "Applied 12 Nov · 4 weeks ago". */
  applied?: string | null;
  /** Already worded on the server: "Last reply 4 weeks ago". */
  reply?: string | null;
  /** When set, the job's name links to its page. */
  href?: string;
}

/**
 * One line of the job an update is about: company and role, current status, when it was applied
 * and, where known, how long since the last reply. It shows only what is known: an email with no
 * job, a saved job or a found application carries no invented applied date.
 */
export function JobBasics({ company, title, status, noResponse, applied, reply, href }: JobBasicsProps) {
  const name = [company, title].filter(Boolean).join(', ');
  if (!name && !status && !noResponse && !applied && !reply) return null;
  return (
    <span className="job-basics" data-job-basics>
      {name && (
        <span className="job-basics-name" title={name}>
          {href ? <Link href={href}>{name}</Link> : name}
        </span>
      )}
      {noResponse ? (
        <span className="status" style={{ '--s': 'var(--text-3)' } as React.CSSProperties}>No response</span>
      ) : status && <span className={`status s-${status}`}>{STATUS_LABEL[status]}</span>}
      {applied && <span className="job-basics-meta job-basics-applied">{applied}</span>}
      {reply && <span className="job-basics-meta job-basics-reply">{reply}</span>}
    </span>
  );
}
