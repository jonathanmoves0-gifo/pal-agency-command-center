/**
 * Phase 2 gate (v4.4 criteria 1, 2, 4): a business enters with a source URL
 * and observed date, and a duplicate is detected. Runs on the emulator.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { CaptureError, captureBusiness, recentBusinesses } from '../../server/discovery/capture';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const actor = { actor: 'owner@pal.example' };

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

test('gate: a business enters with its source URL and observed date', async () => {
  const now = new Date('2026-12-04T09:00:00Z');
  const r = await captureBusiness(
    {
      link: 'https://www.instagram.com/victoriadental/p/abc',
      business_name: 'Victoria Dental Clinic',
      extra_links: ['https://www.victoriadental.ug'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Post: "We are hiring a front-desk receptionist"',
      published_date: '2026-12-02',
    },
    { ...actor, now }
  );
  assert.equal(r.is_new_business, true);

  const biz = (await db.collection('businesses').doc(r.business_id).get()).data()!;
  assert.equal(biz.name, 'Victoria Dental Clinic');
  assert.equal(biz.normalised_domain, 'victoriadental.ug');
  assert.deepEqual([...biz.identity_keys].sort(), ['domain:victoriadental.ug', 'instagram:victoriadental']);

  const ev = (await db.collection('evidence_records').doc(r.evidence_id).get()).data()!;
  assert.equal(ev.source_url, 'https://www.instagram.com/victoriadental/p/abc');
  assert.equal(ev.platform, 'instagram');
  assert.equal(ev.observed_date.toDate().toISOString(), now.toISOString());
  assert.equal(ev.published_date.toDate().toISOString().slice(0, 10), '2026-12-02');

  const profile = await db.collection('social_profiles').doc('instagram_victoriadental').get();
  assert.equal(profile.get('business_id'), r.business_id);
});

test('gate: the same business from another link is detected as a duplicate', async () => {
  const first = await db.collection('businesses').where('identity_keys', 'array-contains', 'domain:victoriadental.ug').get();
  const r = await captureBusiness(
    {
      link: 'https://victoriadental.ug/contact',
      business_name: 'Victoria Dental',
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Contact page has no booking form',
    },
    actor
  );
  assert.equal(r.is_new_business, false);
  assert.equal(r.business_id, first.docs[0].id);
  assert.equal((await db.collection('businesses').get()).size, 1);
  const ev = await db.collection('evidence_records').where('business_id', '==', r.business_id).get();
  assert.equal(ev.size, 2, 'both pieces of evidence kept');
});

test('a new linked account is added to the existing business', async () => {
  const r = await captureBusiness(
    {
      link: 'https://www.tiktok.com/@victoriadentalug/video/1',
      business_name: 'Victoria Dental',
      extra_links: ['https://instagram.com/victoriadental'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Comment: "nobody answers your phone"',
    },
    actor
  );
  assert.equal(r.is_new_business, false);
  const biz = (await db.collection('businesses').doc(r.business_id).get()).data()!;
  assert.ok(biz.identity_keys.includes('tiktok:victoriadentalug'));
  assert.equal(biz.version, 2);
});

test('same name with no shared link is NOT merged, but flagged for a human', async () => {
  const r = await captureBusiness(
    {
      link: 'https://www.facebook.com/victoriadentalentebbe',
      business_name: 'Victoria Dental Clinic',
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Page says "call to book" only',
    },
    actor
  );
  assert.equal(r.is_new_business, true);
  assert.equal(r.possible_duplicates.length, 1);
  assert.equal(r.possible_duplicates[0].name, 'Victoria Dental Clinic');
});

test('a post that does not reveal the business is refused with a clear message', async () => {
  await assert.rejects(
    () =>
      captureBusiness(
        { link: 'https://www.instagram.com/p/xyz/', business_name: 'Somebody', country: 'UG', niche: 'dental', what_you_saw: 'x' },
        actor
      ),
    (err: unknown) => err instanceof CaptureError && /website or its profile link/.test(err.message)
  );
  await assert.rejects(
    () =>
      captureBusiness(
        { link: 'https://a.example', business_name: 'A', country: 'FR', niche: 'dental', what_you_saw: 'x' },
        actor
      ),
    CaptureError
  );
});

test('recent businesses list shows the latest evidence', async () => {
  const list = await recentBusinesses(10);
  assert.equal(list.length, 2);
  const vic = list.find((b) => b.latest_evidence?.platform === 'tiktok');
  assert.ok(vic, 'latest evidence for the merged business is the TikTok one');
});
