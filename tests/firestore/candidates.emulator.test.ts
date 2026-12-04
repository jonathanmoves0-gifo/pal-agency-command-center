/**
 * v4.4: "web search finds public posts; Jonathan confirms each one before it
 * becomes evidence". Found posts wait in the review list; only a confirmed
 * post becomes a business with evidence. Runs on the emulator.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { candidateId, confirmCandidate, dashboardCounts, pendingCandidates, rejectCandidate, saveCandidates } from '../../server/discovery/candidates';
import { CaptureError } from '../../server/discovery/capture';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const query = { niche: 'dental', country: 'UG', city: 'Kampala' };
const tiktokPost = 'https://www.tiktok.com/@smileclinicug/video/111';
const redditPost = 'https://www.reddit.com/r/Kampala/comments/abc/any_good_dentist/';
const igPost = 'https://www.instagram.com/p/XYZ123/';

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

test('found posts wait in the review list and nothing becomes evidence yet', async () => {
  const items = [
    { business_name: 'Smile Clinic', source_url: tiktokPost, identity_links: [], excerpt: 'Hiring a receptionist', platform: 'tiktok' },
    { business_name: 'Any good dentist?', source_url: redditPost, identity_links: [], excerpt: 'Nobody answers the phone', platform: 'reddit' },
    { business_name: '(name not shown)', source_url: igPost, identity_links: [], excerpt: 'Book via DM', platform: 'instagram' },
  ];
  const first = await saveCandidates(items, { connector: 'social_search', query });
  assert.deepEqual(first, { added: 3, already_seen: 0 });
  // Same posts found again are not added twice.
  const again = await saveCandidates(items.slice(0, 1), { connector: 'social_search', query });
  assert.deepEqual(again, { added: 0, already_seen: 1 });

  assert.equal((await pendingCandidates()).length, 3);
  assert.equal((await db.collection('businesses').get()).size, 0);
  assert.equal((await db.collection('evidence_records').get()).size, 0);
});

test('confirming a post creates the business and its evidence', async () => {
  const r = await confirmCandidate(candidateId(tiktokPost), { business_name: 'Smile Clinic Kampala' }, 'owner@pal.example');
  assert.equal(r.is_new_business, true);
  const ev = (await db.collection('evidence_records').doc(r.evidence_id).get()).data()!;
  assert.equal(ev.source_url, tiktokPost);
  assert.equal(ev.platform, 'tiktok');
  const cand = (await db.collection('discovery_candidates').doc(candidateId(tiktokPost)).get()).data()!;
  assert.equal(cand.reviewer_decision, 'accepted');
  assert.equal(cand.business_id, r.business_id);
  // Cannot be reviewed twice.
  await assert.rejects(() => rejectCandidate(candidateId(tiktokPost), 'owner@pal.example'), /already reviewed/);
});

test('a post that does not show the business needs its profile or website', async () => {
  await assert.rejects(
    () => confirmCandidate(candidateId(igPost), { business_name: 'Glow Dental' }, 'owner@pal.example'),
    (err: unknown) => err instanceof CaptureError && /website or its profile/.test(err.message)
  );
  const r = await confirmCandidate(
    candidateId(igPost),
    { business_name: 'Glow Dental', extra_link: 'https://www.instagram.com/glowdentalug/' },
    'owner@pal.example'
  );
  assert.equal(r.is_new_business, true);
});

test('rejecting a post removes it from the list and stores nothing', async () => {
  const before = (await db.collection('businesses').get()).size;
  await rejectCandidate(candidateId(redditPost), 'owner@pal.example');
  assert.equal((await pendingCandidates()).length, 0);
  assert.equal((await db.collection('businesses').get()).size, before);
});

test('dashboard counts come straight from the database', async () => {
  const counts = await dashboardCounts();
  assert.equal(counts.leads_total, (await db.collection('businesses').get()).size);
  assert.equal(counts.to_review, 0);
  assert.equal(counts.evidence_total, (await db.collection('evidence_records').get()).size);
});
