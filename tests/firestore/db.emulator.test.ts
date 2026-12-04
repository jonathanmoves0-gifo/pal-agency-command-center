/**
 * Server data layer against the Firestore emulator (no credentials needed).
 * Run with `npm run test:firestore`.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  SchemaError,
  WriteRefusedError,
  createRecord,
  deleteRecord,
  getRecord,
  setDbForTesting,
  updateRecord,
} from '../../server/firestore/db';
import { FirestoreUsageStore } from '../../server/firestore/usageStore';
import { BudgetExceededError, BudgetGuard } from '../../server/budgetGuard';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore` so the emulator is up');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));

before(async () => {
  setDbForTesting(db);
  const cols = await db.listCollections();
  for (const c of cols) await db.recursiveDelete(c);
});

const business = {
  status: 'active',
  name: 'Victoria Dental',
  normalised_domain: 'victoriadental.ug',
  country: 'UG',
  city: 'Kampala',
  niche: 'dental',
  identity_status: 'probable',
};

test('create writes a valid record with id, timestamps and version 1', async () => {
  await createRecord('businesses', 'biz_1', business);
  const saved = await getRecord('businesses', 'biz_1');
  assert.equal(saved?.name, 'Victoria Dental');
  assert.equal(saved?.version, 1);
  assert.equal(saved?.id, 'biz_1');
});

test('create refuses to overwrite an existing record', async () => {
  await assert.rejects(() => createRecord('businesses', 'biz_1', business));
});

test('create refuses shadow fields and bad IDs before touching the database', async () => {
  await assert.rejects(() => createRecord('businesses', 'biz_2', { ...business, isAdmin: true }), SchemaError);
  await assert.rejects(() => createRecord('businesses', 'bad!id', business), SchemaError);
  assert.equal(await getRecord('businesses', 'biz_2'), null);
});

test('update bumps the version, keeps immutable fields, and writes an audit log', async () => {
  const after = await updateRecord('businesses', 'biz_1', { identity_status: 'verified' }, { actor: 'owner@pal.example' });
  assert.equal(after.version, 2);
  assert.equal(after.identity_status, 'verified');
  await assert.rejects(
    () => updateRecord('businesses', 'biz_1', { created: new Date(0) }, { actor: 'x' }),
    WriteRefusedError
  );
  const audits = await db.collection('audit_logs').where('record_id', '==', 'biz_1').get();
  assert.equal(audits.size, 1);
  assert.equal(audits.docs[0].get('actor'), 'owner@pal.example');
});

test('update refuses invalid results', async () => {
  await assert.rejects(
    () => updateRecord('businesses', 'biz_1', { identity_status: 'trusted' }, { actor: 'x' }),
    SchemaError
  );
});

test('evidence is append-only; suppression entries can never be deleted', async () => {
  await createRecord('evidence_records', 'ev_1', {
    status: 'active',
    business_id: 'biz_1',
    source_url: 'https://instagram.com/p/abc',
    platform: 'instagram',
    observed_date: new Date(),
    excerpt: 'We are hiring a receptionist',
    kind: 'observed',
  });
  await assert.rejects(() => updateRecord('evidence_records', 'ev_1', { excerpt: 'edited' }, { actor: 'x' }), WriteRefusedError);
  await assert.rejects(() => deleteRecord('evidence_records', 'ev_1', { actor: 'x' }), WriteRefusedError);

  await createRecord('suppression_list', 'sup_1', { status: 'active', contact: 'a@b.example', reason: 'opt-out', date: new Date() });
  await assert.rejects(() => deleteRecord('suppression_list', 'sup_1', { actor: 'x' }), WriteRefusedError);
});

test('delete is audited', async () => {
  await createRecord('businesses', 'biz_del', business);
  await deleteRecord('businesses', 'biz_del', { actor: 'owner@pal.example' });
  assert.equal(await getRecord('businesses', 'biz_del'), null);
  const audits = await db.collection('audit_logs').where('record_id', '==', 'biz_del').get();
  assert.equal(audits.docs[0].get('action'), 'delete');
});

test('budget guard on Firestore: cap holds under parallel calls and the total persists', async () => {
  const settings = () => ({
    monthlyCapUsd: 0.05,
    killSwitch: false,
    costPerCallUsd: { gemini: 0.01, openrouter: 0, huggingface: 0.1, apify: 0.05, apollo: 0 },
    groundingSurchargeUsd: 0.035,
  });
  const now = new Date('2026-07-15T00:00:00Z');
  // Two guards = two servers sharing one Firestore.
  const a = new BudgetGuard(new FirestoreUsageStore(), settings);
  const b = new BudgetGuard(new FirestoreUsageStore(), settings);
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).charge({ provider: 'gemini', model: 'm', purpose: 't', now }))
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof BudgetExceededError));

  const month = await db.collection('budget_months').doc('2026-07').get();
  assert.equal(month.get('calls'), 5);
  assert.ok(Math.abs(month.get('spent_usd') - 0.05) < 1e-9);
  const usage = await db.collection('api_usage').where('month', '==', '2026-07').get();
  assert.equal(usage.size, 5);
});
