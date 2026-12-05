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
import { candidateId, confirmCandidate, dashboardCounts, pendingCandidates, recheckCandidate, recordCheck, rejectCandidate, rejectClasses, rejectExpired, saveCandidates, searchQuality } from '../../server/discovery/candidates';
import { CaptureError } from '../../server/discovery/capture';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const query = { niche: 'general', country: '', service: 'automation' as const, market: 'africa' as const };
const tiktokPost = 'https://www.tiktok.com/@smileclinicug/video/111';
const redditPost = 'https://www.reddit.com/r/Kampala/comments/abc/any_good_dentist/';
const igPost = 'https://www.instagram.com/p/XYZ123/';
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const posted = daysAgo(4);

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

test('found posts wait in the review list and nothing becomes evidence yet', async () => {
  const items = [
    { business_name: 'Smile Clinic', source_url: tiktokPost, identity_links: [], excerpt: 'I run a dental clinic in Kampala and we are looking for someone to set up a booking system', platform: 'tiktok', published_date: posted.toISOString(), service: 'automation', campaign: 'buyer' },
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
  assert.equal(waiting[0].published_date, posted.toISOString());
  // A search date sorts the list but is not proof.
  assert.equal(waiting[0].date_source, 'search');
  assert.equal(waiting[0].freshness.proven, false);

  assert.equal((await db.collection('businesses').get()).size, 0);
  assert.equal((await db.collection('evidence_records').get()).size, 0);
});

test('confirming needs a proven post date', async () => {
  await assert.rejects(() => confirmCandidate(candidateId(tiktokPost), { business_name: 'Smile Clinic Kampala' }, 'owner@pal.example'), /enter the date it was posted/);
});

test('confirming a post creates the business and its evidence', async () => {
  const r = await confirmCandidate(candidateId(tiktokPost), { business_name: 'Smile Clinic Kampala', post_date: ymd(posted) }, 'owner@pal.example');
  assert.equal(r.is_new_business, true);
  const ev = (await db.collection('evidence_records').doc(r.evidence_id).get()).data()!;
  assert.equal(ev.source_url, tiktokPost);
  assert.equal(ev.published_date.toDate().toISOString().slice(0, 10), ymd(posted));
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
    () => confirmCandidate(candidateId(igPost), { business_name: 'Glow Dental', country: 'UG', post_date: ymd(daysAgo(1)) }, 'owner@pal.example'),
    (err: unknown) => err instanceof CaptureError && /website or its profile/.test(err.message)
  );
  const r = await confirmCandidate(
    candidateId(igPost),
    { business_name: 'Glow Dental', extra_link: 'https://www.instagram.com/glowdentalug/', country: 'UG', post_date: ymd(daysAgo(1)) },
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

test('freshness: checks, rechecks and expired posts', async () => {
  const site = 'https://www.example.org/tenders/crm-system';
  const old = 'https://www.facebook.com/groups/9/posts/8/';
  const renewed = 'https://www.facebook.com/groups/9/posts/7/';
  await saveCandidates(
    [
      { business_name: 'CRM tender', source_url: site, identity_links: [], excerpt: 'Request for proposal: CRM system for our clinics', platform: 'website' },
      { business_name: 'Old ask', source_url: old, identity_links: [], excerpt: 'I run a salon and I need someone to build a booking website', platform: 'facebook' },
      { business_name: 'Renewed ask', source_url: renewed, identity_links: [], excerpt: 'I run a clinic and I need a CRM set up for my team', platform: 'facebook' },
    ],
    { connector: 'intent_search', query }
  );

  // PAL opens the website (fake page), reads its dates and the closing words.
  const page = '<meta property="article:published_time" content="' + daysAgo(5).toISOString() + '"><p>This tender has closed.</p>';
  const r = await recheckCandidate(candidateId(site), async () => ({ ok: true, status: 200, text: page }), 'owner@pal.example');
  assert.equal(r.opened, true);
  assert.equal(r.date_found, true);
  assert.equal(r.closed, true);
  let c = (await pendingCandidates(100)).find((x) => x.id === candidateId(site))!;
  assert.equal(c.date_source, 'page');
  assert.equal(c.open_status, 'closed');
  assert.equal(c.freshness.band, 'expired');
  assert.ok(c.last_verified_at);

  // A Facebook post PAL cannot open stays uncertain and unverified.
  const fb = await recheckCandidate(candidateId(old), async () => { throw new Error('must not be fetched'); }, 'owner@pal.example');
  assert.equal(fb.opened, false);
  c = (await pendingCandidates(100)).find((x) => x.id === candidateId(old))!;
  assert.equal(c.open_status, 'uncertain');
  assert.equal(c.last_verified_at, null);

  // Jonathan opens it: posted 40 days ago, so expired, and it cannot be confirmed.
  c = await recordCheck(candidateId(old), { post_date: ymd(daysAgo(40)), competition_providers: 12 }, 'owner@pal.example');
  assert.equal(c.date_source, 'founder');
  assert.equal(c.freshness.band, 'expired');
  assert.equal(c.competition_providers, 12);
  assert.ok(c.last_competition_check_at);
  await assert.rejects(() => confirmCandidate(candidateId(old), { business_name: 'Salon', country: 'UG' }, 'owner@pal.example'), /past the 30-day window/);

  // An old post with a reply from the buyer two days ago is current again.
  c = await recordCheck(candidateId(renewed), { post_date: ymd(daysAgo(40)), last_activity_date: ymd(daysAgo(2)), open_status: 'open' }, 'owner@pal.example');
  assert.equal(c.freshness.band, 'hot');

  // Expired posts can be rejected in bulk; nothing is deleted.
  assert.equal(await rejectExpired('owner@pal.example'), 2);
  assert.equal((await db.collection('discovery_candidates').doc(candidateId(old)).get()).get('reviewer_decision'), 'rejected');
  await rejectCandidate(candidateId(renewed), 'owner@pal.example');
});

test('dashboard counts come straight from the database', async () => {
  const counts = await dashboardCounts();
  assert.equal(counts.leads_total, (await db.collection('businesses').get()).size);
  assert.equal(counts.to_review, 0);
  assert.equal(counts.evidence_total, (await db.collection('evidence_records').get()).size);
});
