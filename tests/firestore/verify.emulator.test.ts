/**
 * Phase 3 gate (v4.4): failed verification blocks approval; every point has
 * a stated reason. Runs on the emulator with a fake website check.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { captureBusiness } from '../../server/discovery/capture';
import { decideLead, latestScore, leadDetail, verifyBusiness } from '../../server/verification/verify';
import type { AuditedBusinessData } from '../../server/webCrawler';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const now = new Date();

function fakeSite(over: Partial<AuditedBusinessData> = {}) {
  const site: AuditedBusinessData = {
    emails: ['hello@victoriadental.ug'],
    phones: [],
    whatsappNumbers: [],
    hasDirectWhatsAppLink: false,
    decisionMakers: [{ name: 'Dr Jane Okello', role: 'Practice owner', source: 'https://victoriadental.ug/about' }],
    audit: {
      reachable: true,
      has_ssl: true,
      has_mobile_viewport: true,
      has_booking_tool: false,
      booking_tools_found: [],
      has_live_chat: false,
      chat_tools_found: [],
      cta_count: 1,
      page_title: 'Victoria Dental',
      homepage_excerpt: '',
      checked_urls: ['https://victoriadental.ug/'],
      audited_at: now.toISOString(),
    },
    sources: [],
    socialLinks: ['https://www.instagram.com/victoriadental', 'https://www.facebook.com/victoriadentalug'],
    ...over,
  };
  return async () => site;
}

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

test('freshness gate: the same buyer post with no known date fails the evidence gate', async () => {
  const cap = await captureBusiness(
    {
      link: 'https://www.instagram.com/smiledentalkla/p/xyz',
      business_name: 'Smile Dental',
      extra_links: ['https://smiledental.ug'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Post: "We are looking for someone to set up an online booking system and WhatsApp chatbot for our clinic"',
    },
    { actor: 'owner@pal.example', now }
  );
  const r = await verifyBusiness(cap.business_id, { actor: 'owner@pal.example', now, audit: fakeSite({ emails: ['hello@smiledental.ug'], socialLinks: [], decisionMakers: [] }) });
  assert.equal(r.score.gates.evidence.pass, false);
  assert.match(r.score.gates.evidence.reason, /no known post date/);
});

test('gate: a verified, reachable active buyer is scored with a reason for every point, and can be approved', async () => {
  const cap = await captureBusiness(
    {
      link: 'https://www.instagram.com/victoriadental/p/abc',
      business_name: 'Victoria Dental',
      extra_links: ['https://victoriadental.ug'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Post: "We are looking for someone to set up an online booking system and WhatsApp chatbot for our clinic"',
      // Freshness gate: the post date is known (posted two days ago).
      published_date: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
    },
    { actor: 'owner@pal.example', now }
  );
  const r = await verifyBusiness(cap.business_id, { actor: 'owner@pal.example', now, audit: fakeSite() });

  assert.equal(r.identity_status, 'verified');
  assert.equal(r.score.gates_passed, true);
  for (const [k, why] of Object.entries(r.score.explanations)) assert.ok(why.length > 10, `${k} has no reason`);

  // Stored: score with gates and reasons, a signal with expiry, the owner with a source,
  // and the Facebook page the website links to, as an official link.
  const s = (await latestScore(cap.business_id))!;
  assert.equal(s.total, r.score.total);
  assert.match(s.gate_results.identity, /^pass/);
  assert.equal(s.model_version, 'opportunity-v1');
  assert.equal(Object.keys(s.explanations).length, 9);
  assert.equal(s.points.motivation, 20); // asks for a provider, dated
  assert.equal(Object.keys(s.readiness_areas).length, 6);
  assert.match(s.readiness_areas.access, /^strong/); // owner named on the website, plus a public contact
  assert.match(s.gate_results.readiness, /^pass/);
  assert.ok((s.evidence_confidence ?? 0) > 50);
  const detail = await leadDetail(cap.business_id);
  assert.equal(detail.signals[0].category, 'active_buyer');
  assert.ok(detail.signals[0].expiry_date);
  assert.equal(detail.contacts[0].name, 'Dr Jane Okello');
  const biz = (await db.collection('businesses').doc(cap.business_id).get()).data()!;
  assert.ok(biz.identity_keys.includes('facebook:victoriadentalug'));
  assert.equal(biz.status, 'qualified');

  await decideLead(cap.business_id, 'approved', 'owner@pal.example');
  assert.equal((await db.collection('businesses').doc(cap.business_id).get()).get('status'), 'approved');
});

test('gate: receptionist hiring alone fails the evidence gate', async () => {
  const cap = await captureBusiness(
    {
      link: 'https://www.facebook.com/brightsmileug/posts/9',
      business_name: 'Bright Smile',
      extra_links: ['https://brightsmile.ug'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'WE ARE HIRING – FRONT DESK RECEPTIONIST. Send your CV.',
    },
    { actor: 'owner@pal.example', now }
  );
  const r = await verifyBusiness(cap.business_id, { actor: 'owner@pal.example', now, audit: fakeSite() });
  assert.equal(r.score.gates.evidence.pass, false);
  assert.equal(r.score.band, 'Rejected');
});

test('gate: failed verification blocks approval', async () => {
  // A post with no problem signal, and a business that shows no contact route.
  const cap = await captureBusiness(
    {
      link: 'https://www.tiktok.com/@smilekla/video/1',
      business_name: 'Smile KLA',
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Top dental clinic in Kampala',
    },
    { actor: 'owner@pal.example', now }
  );
  const r = await verifyBusiness(cap.business_id, { actor: 'owner@pal.example', now, audit: fakeSite() });
  assert.equal(r.score.gates_passed, false);
  assert.equal(r.score.band, 'Rejected');
  assert.equal((await db.collection('businesses').doc(cap.business_id).get()).get('status'), 'blocked');

  await assert.rejects(() => decideLead(cap.business_id, 'approved', 'owner@pal.example'), /Approval blocked/);
  // Rejecting is always allowed.
  await decideLead(cap.business_id, 'rejected', 'owner@pal.example');
});

test('a lead that was never checked cannot be approved', async () => {
  const cap = await captureBusiness(
    { link: 'https://glowdental.ug', business_name: 'Glow Dental', country: 'UG', niche: 'dental', what_you_saw: 'Nobody answers the phone' },
    { actor: 'owner@pal.example', now }
  );
  await assert.rejects(() => decideLead(cap.business_id, 'approved', 'owner@pal.example'), /Check this lead first/);
});

test('re-checking keeps score history (one record per run)', async () => {
  const biz = (await db.collection('businesses').where('name', '==', 'Glow Dental').get()).docs[0];
  await verifyBusiness(biz.id, { actor: 'x', now, audit: fakeSite({ socialLinks: [] }) });
  await verifyBusiness(biz.id, { actor: 'x', now: new Date(now.getTime() + 1000), audit: fakeSite({ socialLinks: [] }) });
  assert.equal((await db.collection('lead_scores').where('business_id', '==', biz.id).get()).size, 2);
});
