/**
 * Approach (Audit & Plan v5.0 §5): an approved lead is rechecked, gets a
 * diagnosis and a draft; Jonathan approves it; marking it sent is locked
 * until PAL's website is live; an opt-out stops everything. PAL sends nothing.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { captureBusiness } from '../../server/discovery/capture';
import { decideLead, verifyBusiness } from '../../server/verification/verify';
import { decideDraft, listDrafts, markSent, prepareDraft, suppress } from '../../server/outreach/drafts';
import type { AuditedBusinessData } from '../../server/webCrawler';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const now = new Date();

const site: AuditedBusinessData = {
  emails: ['hello@kololosmiles.ug'],
  phones: [],
  whatsappNumbers: [],
  hasDirectWhatsAppLink: false,
  decisionMakers: [],
  audit: {
    reachable: true, has_ssl: true, has_mobile_viewport: true, has_booking_tool: false, booking_tools_found: [], has_live_chat: false,
    chat_tools_found: [], cta_count: 1, page_title: 'Kololo Smiles', homepage_excerpt: '', checked_urls: ['https://kololosmiles.ug/'], audited_at: now.toISOString(),
  },
  sources: [],
  socialLinks: ['https://www.instagram.com/kololosmiles'],
};
const audit = async () => site;
let businessId = '';

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
  delete process.env.PAL_WEBSITE_URL;
  const cap = await captureBusiness(
    {
      link: 'https://www.instagram.com/kololosmiles/p/abc',
      business_name: 'Kololo Smiles',
      extra_links: ['https://kololosmiles.ug'],
      country: 'UG',
      niche: 'dental',
      what_you_saw: 'Post: "We are looking for someone to set up an online booking system and WhatsApp chatbot for our clinic"',
      published_date: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
    },
    { actor: 'owner@pal.example', now }
  );
  businessId = cap.business_id;
});

test('no draft before Jonathan approves the lead', async () => {
  await assert.rejects(prepareDraft(businessId, { actor: 'owner@pal.example', now, audit }), /Approve the lead first/);
});

test('an approved lead is rechecked and gets a diagnosis and an honest draft, waiting for approval', async () => {
  await verifyBusiness(businessId, { actor: 'owner@pal.example', now, audit });
  await decideLead(businessId, 'approved', 'owner@pal.example');
  const d = await prepareDraft(businessId, { actor: 'owner@pal.example', now, audit });
  assert.equal(d.channel, 'email');
  assert.equal(d.contact, 'hello@kololosmiles.ug');
  assert.equal(d.uncertain, true); // nobody opened the post to check it is still open
  assert.match(d.text, /don't know whether you've already found someone/);
  assert.match(d.text, /can't book online on your website/);

  const { drafts, website_live } = await listDrafts();
  assert.equal(website_live, false);
  const view = drafts.find((x) => x.id === d.id)!;
  assert.equal(view.approval_status, 'pending');
  assert.equal(Object.keys(view.diagnosis).length, 6);
  assert.equal(Object.keys(view.recheck).length, 6);
  assert.match(view.recheck.provider_chosen, /^uncertain/);
  assert.ok(view.outreach_rules.length > 0); // Uganda's rules shown with the draft
  // The public email is kept on the business, with its source.
  assert.equal((await db.collection('businesses').doc(businessId).get()).get('public_email'), 'hello@kololosmiles.ug');
});

test('approval keeps the opt-out; sending is locked until PAL\'s website is live', async () => {
  const { drafts } = await listDrafts();
  const d = drafts[0];
  await assert.rejects(markSent(d.id, 'owner@pal.example'), /website is not live/);
  await assert.rejects(decideDraft(d.id, 'approved', 'owner@pal.example', { text: d.text.replace(/If you'd rather[^\n]*/, '') }), /opt-out/);
  await decideDraft(d.id, 'approved', 'owner@pal.example', { text: d.text.replace('15-minute', '20-minute') });

  process.env.PAL_WEBSITE_URL = 'https://pal.example';
  try {
    await markSent(d.id, 'owner@pal.example');
    const sent = (await listDrafts()).drafts.find((x) => x.id === d.id)!;
    assert.equal(sent.status, 'sent');
    assert.ok(sent.sent_at);
    assert.match(sent.text, /20-minute/);
  } finally {
    delete process.env.PAL_WEBSITE_URL;
  }
});

test('a provider already chosen blocks the approach; an opt-out stops every later draft', async () => {
  await db.collection('discovery_candidates').doc('cand_kololo').set({
    status: 'accepted', business_id: businessId, url: 'https://www.instagram.com/kololosmiles/p/abc', provider_chosen: true, open_status: 'closed',
  });
  await assert.rejects(prepareDraft(businessId, { actor: 'owner@pal.example', now, audit }), /chosen a provider|Sources disagree/);
  await db.collection('discovery_candidates').doc('cand_kololo').delete();

  await suppress(businessId, 'hello@kololosmiles.ug', 'Replied no', 'owner@pal.example');
  await assert.rejects(prepareDraft(businessId, { actor: 'owner@pal.example', now, audit }), /asked not to be contacted/);
});
