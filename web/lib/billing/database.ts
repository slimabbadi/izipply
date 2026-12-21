import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { billingRecords, billingReferences } from '../db/schema';
import { emptyRecord, type BillingRecord } from './entitlements';
import type { BillingStore } from './store';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function withBillingUser<T>(db: Db, userId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [scope] = await tx.select({
      isolated: sql<boolean>`row_security_active('billing_records')`,
    }).from(sql`set_config('app.user_id', ${userId}, true)`);
    if (!scope?.isolated) throw new Error('Billing requires active row security');
    return work(tx);
  });
}

function restore(record: BillingRecord, userId: string): BillingRecord {
  if (record.userId !== userId) throw new Error('Billing record owner mismatch');
  for (const sub of Object.values(record.subscriptions)) {
    for (const key of ['currentPeriodEnd', 'cancelAt', 'canceledAt', 'pausedAt', 'graceFrom', 'paidThrough', 'refundedAt'] as const) {
      if (sub[key] !== null) sub[key] = new Date(sub[key]);
    }
  }
  for (const pass of record.passes) {
    pass.grantedAt = new Date(pass.grantedAt);
    if (pass.revokedAt !== null) pass.revokedAt = new Date(pass.revokedAt);
  }
  return record;
}

export function readBillingRecord(db: Db, userId: string): Promise<BillingRecord | null> {
  return withBillingUser(db, userId, async (tx) => {
    const [row] = await tx.select({ record: billingRecords.record }).from(billingRecords).where(eq(billingRecords.userId, userId));
    return row ? restore(row.record, userId) : null;
  });
}

function references(record: BillingRecord) {
  return new Set([...Object.keys(record.subscriptions), ...record.passes.map((pass) => pass.transactionId)]);
}

export function databaseBillingStore(db: Db): BillingStore {
  return {
    async findUserId({ transactionId, subscriptionId }) {
      const paddleId = subscriptionId ?? transactionId;
      const [row] = await db.select({ userId: billingReferences.userId }).from(billingReferences)
        .where(eq(billingReferences.paddleId, paddleId));
      return row?.userId ?? null;
    },
    update(userId, fn) {
      return withBillingUser(db, userId, async (tx) => {
        await tx.insert(billingRecords).values({ userId, record: emptyRecord(userId) }).onConflictDoNothing();
        const owner = eq(billingRecords.userId, userId);
        const [row] = await tx.select({ record: billingRecords.record }).from(billingRecords).where(owner).for('update');
        const before = restore(row.record, userId);
        const record = fn(before);
        if (record === before) return;
        if (record.userId !== userId) throw new Error('Cannot transfer a billing record');
        const previous = references(before);
        const added = [...references(record)].filter((id) => !previous.has(id));
        if (added.length) {
          await tx.insert(billingReferences).values(added.map((paddleId) => ({ paddleId, userId })));
        }
        await tx.update(billingRecords).set({ record }).where(owner);
      });
    },
  };
}
