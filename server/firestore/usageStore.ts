/**
 * Budget-guard storage in Firestore. Each paid call is checked and recorded
 * in one transaction on budget_months/{YYYY-MM}, so several servers running
 * at once still cannot overshoot the monthly cap.
 */
import type { UsageEvent, UsageStore } from '../budgetGuard';
import { getDb, SchemaError } from './db';
import { validateRecord } from './schema';

export class FirestoreUsageStore implements UsageStore {
  async monthTotal(month: string): Promise<number> {
    const db = await getDb();
    const snap = await db.collection('budget_months').doc(month).get();
    return snap.exists ? Number(snap.get('spent_usd') ?? 0) : 0;
  }

  async append(event: UsageEvent): Promise<void> {
    await this.tryReserve(event, Number.POSITIVE_INFINITY);
  }

  async tryReserve(event: UsageEvent, capUsd: number): Promise<boolean> {
    const db = await getDb();
    const monthRef = db.collection('budget_months').doc(event.month);
    const usageRef = db.collection('api_usage').doc();
    const now = new Date(event.at);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(monthRef);
      const prev = snap.exists ? (snap.data() as Record<string, unknown>) : null;
      const spent = Number(prev?.spent_usd ?? 0);
      if (spent + event.estimated_cost_usd > capUsd + 1e-9) return false;

      const month = {
        id: event.month,
        created: (prev?.created as Date | undefined) ?? now,
        updated: now,
        status: 'open',
        version: Number(prev?.version ?? 0) + 1,
        month: event.month,
        spent_usd: Number((spent + event.estimated_cost_usd).toFixed(6)),
        calls: Number(prev?.calls ?? 0) + 1,
      };
      const usage = { id: usageRef.id, created: now, updated: now, status: 'recorded', version: 1, ...event };
      for (const [name, record] of [['budget_months', month], ['api_usage', usage]] as const) {
        const problems = validateRecord(name, record);
        if (problems.length) throw new SchemaError(name, problems);
      }
      tx.set(monthRef, month);
      tx.create(usageRef, usage);
      return true;
    });
  }
}
