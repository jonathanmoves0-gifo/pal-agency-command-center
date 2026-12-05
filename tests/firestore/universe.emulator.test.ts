/**
 * Business list (Audit & Plan v5.0 §5): Google Maps places become businesses
 * in the list (not leads); recent reviews that describe a problem PAL solves
 * and website growth news become signals waiting for review. Runs on the
 * emulator with a fake Apify response and fake web pages.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { buildUniverse, listProspects, prospectId, scanProspect } from '../../server/discovery/universe';
import { confirmCandidate, pendingCandidates } from '../../server/discovery/candidates';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

const places = [
  {
    title: 'Bright Smile Dental',
    placeId: 'ChIJbright0000001',
    website: 'https://brightsmile.example.ug/',
    phone: '+256 700 000001',
    categoryName: 'Dentist',
    totalScore: 4.2,
    reviewsCount: 87,
    reviews: [
      { reviewId: 'r1', text: 'Called five times, nobody answered and they never called back.', publishedAtDate: daysAgo(6), stars: 1 },
      { reviewId: 'r2', text: 'Lovely staff and a quick appointment.', publishedAtDate: daysAgo(3), stars: 5 },
      { reviewId: 'r3', text: 'Nobody answers the phone.', publishedAtDate: daysAgo(200), stars: 2 },
    ],
  },
  { title: 'Bright Smile Dental', placeId: 'ChIJbright0000002', categoryName: 'Dentist', reviews: [] },
  { title: 'Closed Clinic', placeId: 'ChIJclosed0000001', permanentlyClosed: true },
];

const fakeApify = (async () => new Response(JSON.stringify(places), { status: 200 })) as unknown as typeof fetch;
const guard = { charge: async () => ({}) as never };

test('the business list is built from real places; only recent problem reviews become signals', async () => {
  const r = await buildUniverse({ country: 'UG', city: 'Kampala', niche: 'dental', max: 10, reviews: 5 }, { token: 't', fetchImpl: fakeApify, guard, now });
  assert.equal(r.places, 2); // the closed one is skipped
  assert.equal(r.added, 2);
  assert.equal(r.review_signals, 1); // the 200-day-old complaint and the praise are not signals

  const list = await listProspects();
  const bright = list.prospects.find((p) => p.id === prospectId('ChIJbright0000001'))!;
  assert.equal(bright.branches, 2); // two listings with the same name
  assert.equal(bright.website_status, 'unscanned');
  assert.equal(bright.signal_count, 1);
  // Nothing became a lead.
  assert.equal((await db.collection('businesses').get()).size, 0);

  const waiting = await pendingCandidates(50);
  const review = waiting.find((c) => c.campaign === 'reviews')!;
  assert.equal(review.intent.cls, 'C');
  assert.equal(review.date_source, 'page');
  assert.equal(review.freshness.band, 'hot');
  assert.equal(review.prospect_id, bright.id);

  // Building again does not duplicate the list or the signals.
  const again = await buildUniverse({ country: 'UG', city: 'Kampala', niche: 'dental', max: 10, reviews: 5 }, { token: 't', fetchImpl: fakeApify, guard, now });
  assert.equal(again.added, 0);
  assert.equal(again.already_listed, 2);
});

test('a website scan records how customers can book, and growth news becomes a signal', async () => {
  const pages: Record<string, string> = {
    'https://brightsmile.example.ug/': '<p>Call us to book.</p><a href="/news">News</a><a href="https://wa.me/256700000001">WhatsApp</a>',
    'https://brightsmile.example.ug/news': `<meta property="article:published_time" content="${daysAgo(9)}"><p>We are proud to announce our new branch in Ntinda, opening next month.</p>`,
  };
  const fetchPage = async (url: string) => (pages[url] ? { ok: true, status: 200, text: pages[url] } : { ok: false, status: 404, text: '' });
  const r = await scanProspect(prospectId('ChIJbright0000001'), fetchPage, 'owner@pal.example', now);
  assert.equal(r.status, 'scanned');
  assert.equal(r.signals, 1);
  assert.equal(r.facts?.online_booking, false);
  assert.equal(r.facts?.whatsapp_link, true);

  const growth = (await pendingCandidates(50)).find((c) => c.campaign === 'website')!;
  assert.equal(growth.intent.cls, 'D');
  assert.equal(growth.date_source, 'page');
  assert.equal(growth.freshness.band, 'hot'); // growth news 9 days old

  // A listing with no website is marked, not guessed.
  const none = await scanProspect(prospectId('ChIJbright0000002'), fetchPage, 'owner@pal.example', now);
  assert.equal(none.status, 'none');
});

test('confirming a review signal identifies the business from its Maps place and website', async () => {
  const review = (await pendingCandidates(50)).find((c) => c.campaign === 'reviews')!;
  const r = await confirmCandidate(review.id, { business_name: 'Bright Smile Dental', country: 'UG' }, 'owner@pal.example', now);
  assert.equal(r.is_new_business, true);
  const biz = (await db.collection('businesses').doc(r.business_id).get()).data()!;
  assert.ok(biz.identity_keys.includes('maps:ChIJbright0000001'));
  assert.ok(biz.identity_keys.some((k: string) => k.startsWith('domain:')));
});

test('qualifying a business from the list uses its Maps listing and website scan, and says what is unknown', async () => {
  const { verifyBusiness, latestScore } = await import('../../server/verification/verify');
  const biz = (await db.collection('businesses').get()).docs.find((d) => d.get('name') === 'Bright Smile Dental')!;
  // The website cannot be opened today, so PAL falls back to the earlier scan.
  const unreachable = async () => ({ emails: [], phones: [], whatsappNumbers: [], hasDirectWhatsAppLink: false, decisionMakers: [], sources: [], socialLinks: [], audit: { reachable: false, has_ssl: false, has_mobile_viewport: false, has_booking_tool: false, booking_tools_found: [], has_live_chat: false, chat_tools_found: [], cta_count: 0, page_title: '', homepage_excerpt: '', checked_urls: [], audited_at: now.toISOString() } });
  const r = await verifyBusiness(biz.id, { actor: 'owner@pal.example', now, audit: unreachable });
  assert.equal(r.score.areas.fit.level, 'strong'); // open on Google Maps, dental, Uganda
  assert.equal(r.score.areas.capacity.level, 'strong'); // two branches on Maps
  assert.equal(r.score.areas.problem.level, 'supporting'); // one recent review
  assert.equal(r.score.areas.growth.level, 'unknown'); // the growth news was not confirmed into this lead
  assert.equal(r.score.gates.evidence.pass, false); // a complaint alone is not enough
  const s = (await latestScore(biz.id))!;
  assert.equal(s.model_version, 'opportunity-v1');
  assert.match(s.readiness_areas.growth, /^unknown/);
});
