import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  BudgetExceededError,
  BudgetGuard,
  FileUsageStore,
  MemoryUsageStore,
  type BudgetSettings,
} from './budgetGuard';

function settings(overrides: Partial<BudgetSettings> = {}): () => BudgetSettings {
  return () => ({
    monthlyCapUsd: 0.03,
    killSwitch: false,
    costPerCallUsd: { gemini: 0.01, openrouter: 0, huggingface: 0.1, apify: 0.05, apollo: 0 },
    groundingSurchargeUsd: 0.035,
    ...overrides,
  });
}

const may = new Date('2026-05-10T12:00:00Z');

test('gate: a paid call is blocked when the monthly cap is reached', async () => {
  const store = new MemoryUsageStore();
  const guard = new BudgetGuard(store, settings());
  for (let i = 0; i < 3; i++) await guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
  await assert.rejects(
    () => guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may }),
    BudgetExceededError
  );
  assert.equal(store.events.length, 3, 'the blocked call is not recorded');
});

test('kill switch blocks every call, even free ones', async () => {
  const guard = new BudgetGuard(new MemoryUsageStore(), settings({ killSwitch: true }));
  await assert.rejects(() => guard.charge({ provider: 'openrouter', model: 'free', purpose: 't' }), /Kill switch/);
});

test('free calls still pass when the cap is used up, and are logged', async () => {
  const store = new MemoryUsageStore();
  const guard = new BudgetGuard(store, settings({ monthlyCapUsd: 0 }));
  await guard.charge({ provider: 'openrouter', model: 'free', purpose: 't', now: may });
  assert.equal(store.events.length, 1);
  assert.equal(store.events[0].estimated_cost_usd, 0);
});

test('grounded Gemini calls cost more; a call that would cross the cap is refused', async () => {
  const guard = new BudgetGuard(new MemoryUsageStore(), settings({ monthlyCapUsd: 0.04 }));
  await assert.rejects(
    () => guard.charge({ provider: 'gemini', model: 'm', purpose: 't', grounded: true, now: may }),
    BudgetExceededError
  );
  await guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
});

test('parallel calls cannot overshoot the cap', async () => {
  const store = new MemoryUsageStore();
  const guard = new BudgetGuard(store, settings({ monthlyCapUsd: 0.05 }));
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () => guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may }))
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.ok((await store.monthTotal('2026-05')) <= 0.05 + 1e-9);
});

test('spending resets in a new month', async () => {
  const guard = new BudgetGuard(new MemoryUsageStore(), settings({ monthlyCapUsd: 0.01 }));
  await guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
  await guard.charge({ provider: 'gemini', model: 'm', purpose: 't', now: new Date('2026-06-01T00:00:01Z') });
});

test('file store keeps the running total across restarts (recoverable after a crash)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pal-usage-')), 'api_usage.jsonl');
  const first = new BudgetGuard(new FileUsageStore(file), settings());
  await first.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
  await first.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
  fs.appendFileSync(file, 'not json\n');

  const restarted = new BudgetGuard(new FileUsageStore(file), settings());
  await restarted.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may });
  await assert.rejects(
    () => restarted.charge({ provider: 'gemini', model: 'm', purpose: 't', now: may }),
    BudgetExceededError
  );
  const status = await restarted.status(may);
  assert.equal(status.blocked, true);
  assert.equal(status.spent_usd, 0.03);
});

test('every paid provider can be recorded in the Firestore spending log', async () => {
  const { COLLECTIONS } = await import('./firestore/schema');
  const { settingsFromEnv } = await import('./budgetGuard');
  const allowed = (COLLECTIONS.api_usage.fields.provider as { enum: readonly string[] }).enum;
  for (const provider of Object.keys(settingsFromEnv().costPerCallUsd)) {
    assert.ok(allowed.includes(provider), `${provider} missing from api_usage schema`);
  }
});
