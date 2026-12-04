/**
 * Budget guard with kill switch (v4.4 Phase 1).
 *
 * Every paid call asks the guard first. The guard records the call's
 * estimated cost *before* it runs (so parallel calls cannot overshoot the
 * cap) and refuses when the kill switch is on or the monthly cap would be
 * exceeded. Google Cloud budget alerts only send emails; this is the part
 * that actually stops spending.
 */
import fs from 'fs';
import path from 'path';

export type PaidProvider = 'gemini' | 'openrouter' | 'huggingface' | 'apify' | 'apollo';

export interface UsageEvent {
  at: string; // ISO time
  month: string; // YYYY-MM (UTC)
  provider: PaidProvider;
  model: string;
  purpose: string;
  estimated_cost_usd: number;
}

export interface UsageStore {
  monthTotal(month: string): Promise<number>;
  append(event: UsageEvent): Promise<void>;
  /**
   * Optional atomic check-and-record, for stores shared by several servers
   * (Firestore). Returns false, recording nothing, if the event would take
   * the month over the cap.
   */
  tryReserve?(event: UsageEvent, capUsd: number): Promise<boolean>;
}

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export interface BudgetSettings {
  monthlyCapUsd: number;
  killSwitch: boolean;
  /** Estimated cost per call, by provider. */
  costPerCallUsd: Record<PaidProvider, number>;
  /** Extra estimated cost when a Gemini call uses Google Search grounding. */
  groundingSurchargeUsd: number;
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function settingsFromEnv(): BudgetSettings {
  return {
    monthlyCapUsd: envNumber('PAL_MONTHLY_AI_CAP_USD', 5),
    killSwitch: /^(1|on|true|yes)$/i.test(process.env.PAL_KILL_SWITCH ?? ''),
    costPerCallUsd: {
      gemini: envNumber('PAL_COST_GEMINI_CALL_USD', 0.01),
      openrouter: envNumber('PAL_COST_OPENROUTER_CALL_USD', 0),
      huggingface: envNumber('PAL_COST_VIDEO_CALL_USD', 0.1),
      apify: envNumber('PAL_COST_APIFY_CALL_USD', 0.05),
      // Apollo is paid in its own credits (75/month free), not dollars.
      apollo: 0,
    },
    groundingSurchargeUsd: envNumber('PAL_COST_GROUNDING_USD', 0.035),
  };
}

export function monthKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

/** Simple in-process lock so check-and-record is atomic within one server. */
class Mutex {
  private tail: Promise<void> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    this.tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}

export class BudgetGuard {
  private lock = new Mutex();

  constructor(
    private store: UsageStore,
    private settings: () => BudgetSettings = settingsFromEnv
  ) {}

  /**
   * Reserve budget for one paid call, or throw BudgetExceededError.
   * Call this immediately before the request is sent.
   */
  async charge(opts: {
    provider: PaidProvider;
    model: string;
    purpose: string;
    grounded?: boolean;
    /** Estimated cost of this call when it varies (e.g. per result); overrides the per-call setting. */
    costUsd?: number;
    now?: Date;
  }): Promise<UsageEvent> {
    const s = this.settings();
    if (s.killSwitch) {
      throw new BudgetExceededError('Kill switch is on: all paid calls are stopped (PAL_KILL_SWITCH).');
    }
    const cost =
      opts.costUsd !== undefined && Number.isFinite(opts.costUsd) && opts.costUsd >= 0
        ? opts.costUsd
        : s.costPerCallUsd[opts.provider] + (opts.grounded && opts.provider === 'gemini' ? s.groundingSurchargeUsd : 0);
    const now = opts.now ?? new Date();
    const month = monthKey(now);

    const event: UsageEvent = {
      at: now.toISOString(),
      month,
      provider: opts.provider,
      model: opts.model,
      purpose: opts.purpose,
      estimated_cost_usd: Number(cost.toFixed(6)),
    };
    const refuse = async (): Promise<never> => {
      const spent = await this.store.monthTotal(month);
      throw new BudgetExceededError(
        `Monthly AI budget reached: $${spent.toFixed(2)} of $${s.monthlyCapUsd.toFixed(2)} used in ${month}. ` +
          'Paid calls are blocked until next month or until the cap is raised.'
      );
    };

    return this.lock.run(async () => {
      if (this.store.tryReserve) {
        // Free calls are always logged; paid calls only if under the cap.
        const ok = await this.store.tryReserve(event, cost > 0 ? s.monthlyCapUsd : Number.POSITIVE_INFINITY);
        return ok ? event : refuse();
      }
      const spent = await this.store.monthTotal(month);
      if (cost > 0 && spent + cost > s.monthlyCapUsd + 1e-9) return refuse();
      await this.store.append(event);
      return event;
    });
  }

  async status(now = new Date()) {
    const s = this.settings();
    const month = monthKey(now);
    const spent = await this.store.monthTotal(month);
    return {
      month,
      spent_usd: Number(spent.toFixed(4)),
      cap_usd: s.monthlyCapUsd,
      kill_switch: s.killSwitch,
      blocked: s.killSwitch || spent >= s.monthlyCapUsd,
    };
  }
}

export class MemoryUsageStore implements UsageStore {
  events: UsageEvent[] = [];
  async monthTotal(month: string) {
    return this.events.filter((e) => e.month === month).reduce((sum, e) => sum + e.estimated_cost_usd, 0);
  }
  async append(event: UsageEvent) {
    this.events.push(event);
  }
}

/**
 * Append-only JSON-lines log on local disk. Used until the Firestore
 * api_usage collection is in place. Survives restarts on one machine.
 */
export class FileUsageStore implements UsageStore {
  private totals: Map<string, number> | null = null;

  constructor(private filePath: string) {}

  private load(): Map<string, number> {
    if (this.totals) return this.totals;
    const totals = new Map<string, number>();
    if (fs.existsSync(this.filePath)) {
      for (const line of fs.readFileSync(this.filePath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line) as UsageEvent;
          totals.set(e.month, (totals.get(e.month) ?? 0) + Number(e.estimated_cost_usd || 0));
        } catch {
          // skip a damaged line rather than lose the whole log
        }
      }
    }
    this.totals = totals;
    return totals;
  }

  async monthTotal(month: string) {
    return this.load().get(month) ?? 0;
  }

  async append(event: UsageEvent) {
    const totals = this.load();
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.appendFileSync(this.filePath, `${JSON.stringify(event)}\n`, 'utf8');
    totals.set(event.month, (totals.get(event.month) ?? 0) + event.estimated_cost_usd);
  }
}

/**
 * PAL_DATA_BACKEND=firestore keeps usage in Firestore (api_usage +
 * budget_months), shared safely by every server. Otherwise a local file.
 */
class LazyFirestoreUsageStore implements UsageStore {
  private inner: Promise<UsageStore> | null = null;
  private get() {
    this.inner ??= import('./firestore/usageStore').then((m) => new m.FirestoreUsageStore());
    return this.inner;
  }
  async monthTotal(month: string) {
    return (await this.get()).monthTotal(month);
  }
  async append(event: UsageEvent) {
    return (await this.get()).append(event);
  }
  async tryReserve(event: UsageEvent, capUsd: number) {
    const inner = await this.get();
    return inner.tryReserve!(event, capUsd);
  }
}

export const budgetGuard = new BudgetGuard(
  process.env.PAL_DATA_BACKEND === 'firestore'
    ? new LazyFirestoreUsageStore()
    : new FileUsageStore(process.env.PAL_USAGE_LOG || path.resolve(process.cwd(), 'data', 'api_usage.jsonl'))
);
