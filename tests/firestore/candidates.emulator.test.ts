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
import { candidateId, confirmCandidate, dashboardCounts, pendingCandidates, rejectCandidate, rejectClasses, saveCandidates, searchQuality } from '../../server/discovery/candidates';
import { CaptureError } from '../../server/discovery/capture';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const query = { niche: 'general', country: '', service: 'automation' as const, market: 'africa' as const };
const tiktokPost = 'https://www.tiktok.com/@smileclinicug/video/111';
const redditPost = 'https://www.reddit.com/r/Kampala/comments/abc/any_good_dentist/';
const igPost = 'https://www.instagram.com/p/XYZ123/';

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

test('found posts wait in the review list and nothing becomes evidence yet', async () => {
  const items = [
    { business_name: 'Smile Clinic', source_url: tiktokPost, identity_links: [], excerpt: 'I run a dental clinic in Kampala and we are looking for someone to set up a booking system', platform: 'tiktok', published_date: '2026-12-01T00:00:00.000Z', service: 'automation', campaign: 'buyer' },
    { business_name: 'Web design', source_url: redditPost, identity_links: [], excerpt: 'Do you need a website? I build websites for Nairobi businesses. DM me', platform: 'reddit' },
    { business_name: '(name not shown)', source_url: igPost, identity_links: [], excerpt: 'Best CRM for my business? Replacing HubSpot', platform: 'instagram' },
  ];
  const first = await saveCandidates(items, { connector: 'intent_search', query });
  assert.deepEqual(first, { added: 3, already_seen: 0, by_class: { A: 1, B: 1, C: 0, D: 0, E: 0, F: 1 } });
  // Same posts found again are not added twice.
  const again = await saveCandidates(items.slice(0, 1), { connector: 'intent_search', query });
  assert.equal(again.already_seen, 1);

  const waiting = await pendingCandidates();
  assert.equal(waiting.length, 3);
  // Strongest buyers first; the country is read from the text, never guessed.
  assert.deepEqual(waiting.map((c) => c.intent.cls), ['A', 'B', 'F']);
  assert.equal(waiting[0].country, 'UG');
  assert.equal(waiting[0].published_date, '2026-12-01T00:00:00.000Z');

  assert.equal((await db.collection('businesses').get()).size, 0);
  assert.equal((await db.collection('evidence_records').get()).size, 0);
});

test('confirming a post creates the business and its evidence', async () => {
  const r = await confirmCandidate(candidateId(tiktokPost), { business_name: 'Smile Clinic Kampala' }, 'owner@pal.example');
  assert.equal(r.is_new_business, true);
  const ev = (await db.collection('evidence_records').doc(r.evidence_id).get()).data()!;
  assert.equal(ev.source_url, tiktokPost);
  assert.equal(ev.published_date.toDate().toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(ev.platform, 'tiktok');
  const cand = (await db.collection('discovery_candidates').doc(candidateId(tiktokPost)).get()).data()!;
  assert.equal(cand.reviewer_decision, 'accepted');
  assert.equal(cand.business_id, r.business_id);
  // Cannot be reviewed twice.
  await assert.rejects(() => rejectCandidate(candidateId(tiktokPost), 'owner@pal.example'), /already reviewed/);
});

test('a post that does not show the business needs its profile or website', async () => {
  // The post names no country, so the founder must pick one.
  await assert.rejects(
    () => confirmCandidate(candidateId(igPost), { business_name: 'Glow Dental', extra_link: 'https://www.instagram.com/glowdentalug/' }, 'owner@pal.example'),
    /Pick the country/
  );
  await assert.rejects(
    () => confirmCandidate(candidateId(igPost), { business_name: 'Glow Dental', country: 'UG' }, 'owner@pal.example'),
    (err: unknown) => err instanceof CaptureError && /website or its profile/.test(err.message)
  );
  const r = await confirmCandidate(
    candidateId(igPost),
    { business_name: 'Glow Dental', extra_link: 'https://www.instagram.com/glowdentalug/', country: 'UG' },
    'owner@pal.example'
  );
  assert.equal(r.is_new_business, true);
});

test('rejecting irrelevant posts in bulk marks them rejected and stores nothing', async () => {
  const before = (await db.collection('businesses').get()).size;
  assert.equal(await rejectClasses(['F'], 'owner@pal.example'), 1);
  assert.equal((await db.collection('discovery_candidates').doc(candidateId(redditPost)).get()).get('reviewer_decision'), 'rejected');
  assert.equal((await pendingCandidates()).length, 0);
  assert.equal((await db.collection('businesses').get()).size, before);
});

test('search accuracy is measured from the records', async () => {
  const q = await searchQuality();
  assert.equal(q.posts, 3);
  assert.deepEqual(q.by_class, { A: 1, B: 1, C: 0, D: 0, E: 0, F: 1 });
  assert.equal(q.buyer_rate, 66.7);
  // Both claimed buyers were confirmed, none rejected.
  assert.equal(q.reviewed_buyers, 2);
  assert.equal(q.false_positive_rate, 0);
});

test('dashboard counts come straight from the database', async () => {
  const counts = await dashboardCounts();
  assert.equal(counts.leads_total, (await db.collection('businesses').get()).size);
  assert.equal(counts.to_review, 0);
  assert.equal(counts.evidence_total, (await db.collection('evidence_records').get()).size);
});
