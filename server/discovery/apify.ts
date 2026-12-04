/**
 * Runs an Apify Actor and returns its results (v4.4: Apify free plan,
 * $5/month, "use only for approved Actors"). Every run is charged to the
 * budget guard first, so it also counts against PAL's monthly cap.
 */
import { budgetGuard as defaultGuard, type BudgetGuard } from '../budgetGuard';

/** The only Actors PAL may run. Adding one is a deliberate code change. */
export const APPROVED_ACTORS = {
  googleSearch: 'apify~google-search-scraper',
  googleMaps: 'compass~crawler-google-places',
} as const;

export type ApprovedActor = (typeof APPROVED_ACTORS)[keyof typeof APPROVED_ACTORS];

const API = 'https://api.apify.com/v2';
/** Apify waits at most 300 s for a synchronous run. */
const RUN_TIMEOUT_SECS = 240;

export interface ApifyRunOptions {
  token: string;
  actor: ApprovedActor;
  input: Record<string, unknown>;
  /**
   * Estimated cost in USD, reserved in the budget guard before the run.
   * Results are limited by the Actor input (pages, places), not by a run-level
   * maxItems: Apify refuses runs whose implied cost ceiling is under $0.50.
   */
  estimatedCostUsd: number;
  purpose: string;
  fetchImpl?: typeof fetch;
  guard?: Pick<BudgetGuard, 'charge'>;
  signal?: AbortSignal;
}

export async function runApifyActor<T = Record<string, unknown>>(opts: ApifyRunOptions): Promise<T[]> {
  if (!opts.token) throw new Error('Apify is not switched on: APIFY_TOKEN is missing.');
  if (!Object.values(APPROVED_ACTORS).includes(opts.actor)) {
    throw new Error(`Apify Actor ${opts.actor} is not on PAL's approved list.`);
  }
  const guard = opts.guard ?? defaultGuard;
  // Throws BudgetExceededError when the cap or kill switch stops it.
  await guard.charge({ provider: 'apify', model: opts.actor, purpose: opts.purpose, costUsd: opts.estimatedCostUsd });

  const params = new URLSearchParams({
    timeout: String(RUN_TIMEOUT_SECS),
    clean: 'true',
  });
  const res = await (opts.fetchImpl ?? fetch)(`${API}/acts/${opts.actor}/run-sync-get-dataset-items?${params}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(opts.input),
    signal: opts.signal ?? AbortSignal.timeout((RUN_TIMEOUT_SECS + 30) * 1000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let detail = body.slice(0, 300);
    try {
      detail = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? detail;
    } catch {
      /* keep raw text */
    }
    throw new Error(`Apify run failed (${res.status}). ${detail}`);
  }
  const data = (await res.json()) as unknown;
  return Array.isArray(data) ? (data as T[]) : [];
}
