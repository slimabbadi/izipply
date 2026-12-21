import { deploymentMode } from '../deployment';
import { entitlementFor, type BillingRecord } from './entitlements';
import { TIER_RANK, type Tier } from './plans';

/** Call after authenticating the account and authorizing the resource. */
export function hasPlanAccess(userId: string, record: BillingRecord | null, required: Tier, now: Date): boolean {
  if (deploymentMode() === 'self-hosted') return true;
  if (!userId || record?.userId !== userId) return false;
  const { tier } = entitlementFor(record, now);
  return tier !== 'free' && TIER_RANK[tier] >= TIER_RANK[required];
}
