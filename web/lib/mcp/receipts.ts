import { dayOf, dayPlus } from '../dates';
import type { FoundApplication } from '../emails';
import { isNewApplication, namesAgree, rolesAgree } from '../mail-match';
import type { PendingProposal } from './proposals';

type Addition = Pick<PendingProposal, 'id' | 'kind' | 'company' | 'title' | 'status' | 'appliedAt' | 'problem' | 'separated'>;
type Found = Pick<FoundApplication, 'company' | 'roles' | 'receipt' | 'ids' | 'first' | 'last'>;

/**
 * The receipts that belong to waiting additions, by suggestion id, so one application is one row on Home. Only when
 * it can't be another one: the only suggestion and the only mail at that company, with roles that agree, sent before
 * the receipt came. Everything else stays two rows, and so does mail that says more than "received".
 */
export function pairReceipts<T extends Found>(proposals: readonly Addition[], found: readonly T[]): Map<string, T> {
  const pairs = new Map<string, T>();
  const additions = proposals.filter((proposal) => proposal.kind === 'add' && !proposal.problem);
  for (const addition of additions) {
    const { company, title, status, appliedAt, separated } = addition;
    if (!company || status !== 'applied' || !appliedAt) continue;
    const mail = found.filter((app) => namesAgree(app.company, company));
    const [app] = mail;
    if (!app || mail.length > 1 || additions.filter((other) => namesAgree(other.company, app.company)).length > 1) continue;
    if (!app.receipt || app.ids.some((id) => separated.includes(id))) continue;
    if (!app.roles.every((role) => rolesAgree(role, title))) continue;
    // A day of slack: the agent gives a date, and it can be in another time zone.
    if (dayOf(app.first) < dayPlus(dayOf(appliedAt), -1) || isNewApplication('received', app.last, [{ appliedAt }])) continue;
    pairs.set(addition.id, app);
  }
  return pairs;
}
