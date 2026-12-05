import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntent, intentExpiry, ownerVoice } from './intent';
import { bandFor, scoreLead, type ScoreInput, type ScoreSignal } from './score';

const now = new Date('2026-12-05T10:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function base(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    now,
    country: 'UG',
    countryActive: true,
    identity: { status: 'verified', reason: 'Website links to the Facebook page PAL found.' },
    signals: [],
    decisionMaker: null,
    routes: { emails: ['hello@clinic.ug'], whatsappShown: false, instagram: false, facebook: true, linkedin: false },
    founderConfirmed: true,
    ...over,
  };
}

/** A signal built from real text through the real classifier. */
function sig(text: string, age: number, dateKnown = true): ScoreSignal {
  const r = classifyIntent(text);
  const date = daysAgo(age);
  return {
    cls: r.cls,
    service: r.service,
    date,
    dateKnown,
    expiry: intentExpiry(r, date),
    deadline: r.deadline ? new Date(r.deadline) : null,
    excerpt: text,
    source_url: 'https://facebook.com/groups/1/posts/2',
    platform: 'facebook',
    specificity: r.specificity,
    specifics: r.specifics,
    urgent: r.urgent,
    procurement: r.procurement,
    ownerVoice: ownerVoice(text),
  };
}

const BUYER = 'I run a dental clinic in Kampala and I am looking for someone to set up a WhatsApp booking system that connects to our HubSpot CRM. Budget $800.';

test('bands: A+ 90+, A 80-89, B 65-79, C 50-64, Rejected under 50', () => {
  assert.deepEqual([95, 90, 85, 70, 55, 49].map(bandFor), ['A+', 'A+', 'A', 'B', 'C', 'Rejected']);
});

test('an explicit, specific, recent buyer scores high and passes every gate', () => {
  const r = scoreLead(base({ signals: [sig(BUYER, 2)] }));
  assert.equal(r.intent, 35);
  assert.ok(r.specificity >= 13, `specificity ${r.specificity}`);
  assert.equal(r.fit, 15);
  assert.equal(r.urgency, 6);
  assert.equal(r.decision_maker, 5); // says "I run", not verified
  assert.equal(r.gates_passed, true);
  assert.ok(r.total >= 80, `total ${r.total}`);
  for (const [k, why] of Object.entries(r.explanations)) assert.ok(why.length > 10, `${k} has no reason`);
  assert.match(r.explanations.decision_maker, /not yet verified/);
});

test('weights follow the brief: intent 35, specificity 20, fit 15, urgency 10, decision-maker 10, contact 10', () => {
  const r = scoreLead(base({ signals: [sig(BUYER, 1)], decisionMaker: { name: 'Dr Jane Okello', role: 'Owner', source: 'https://clinic.ug/about' }, routes: { emails: ['a@b.ug'], whatsappShown: true, instagram: false, facebook: true, linkedin: false } }));
  assert.ok(r.intent <= 35 && r.specificity <= 20 && r.fit <= 15 && r.urgency <= 10 && r.decision_maker <= 10 && r.contact <= 10);
  assert.equal(r.decision_maker, 10);
  assert.equal(r.contact, 10);
});

test('receptionist hiring alone is never enough buying evidence', () => {
  const r = scoreLead(base({ signals: [sig('WE ARE HIRING – FRONT DESK RECEPTIONIST. Send your CV.', 1)] }));
  assert.equal(r.gates.evidence.pass, false);
  assert.match(r.gates.evidence.reason, /never enough/);
  assert.equal(r.band, 'Rejected');
  assert.equal(r.intent, 0);
});

test('vendor evaluation and problem-aware score below active buyers', () => {
  const b = scoreLead(base({ signals: [sig('Best affordable CRM for my business, replacing HubSpot after our renewal.', 3)] }));
  const c = scoreLead(base({ signals: [sig('I run a small consulting business and missed calls are my biggest pain point.', 3)] }));
  const a = scoreLead(base({ signals: [sig(BUYER, 3)] }));
  assert.equal(b.intent, 25);
  assert.equal(c.intent, 15);
  assert.ok(a.total > b.total && b.total > c.total);
  assert.equal(c.gates.evidence.pass, true);
});

test('an RFP with a near deadline is urgent; once the deadline passes it fails the evidence gate', () => {
  const rfp = 'Expression of Interest – Website Design and Donation Platform, Maiduguri, Nigeria. Closing date: 13 December 2026.';
  const open = scoreLead(base({ country: 'NG', signals: [sig(rfp, 2)] }));
  assert.equal(open.urgency, 10);
  assert.equal(open.decision_maker, 5);
  const late = scoreLead(base({ country: 'NG', now: new Date('2026-12-20T00:00:00Z'), signals: [sig(rfp, 2)] }));
  assert.equal(late.gates.evidence.pass, false);
});

test('evidence confidence is separate from the score and drops for preview-only, undated evidence', () => {
  const full = scoreLead(base({ signals: [sig(BUYER, 2)] }));
  const thin = scoreLead(base({ founderConfirmed: false, identity: { status: 'probable', reason: 'Website is live.' }, signals: [sig(BUYER, 2, false)] }));
  assert.equal(full.evidence_confidence, 100);
  assert.equal(thin.evidence_confidence, 30 + 8 + 10);
  assert.match(thin.explanations.evidence_confidence, /publication date unknown/);
  assert.equal(thin.urgency, 0);
});

test('gates override the score: no contact route means Rejected whatever the points', () => {
  const r = scoreLead(base({ signals: [sig(BUYER, 1)], routes: { emails: [], whatsappShown: false, instagram: false, facebook: false, linkedin: false } }));
  assert.equal(r.gates.contact_route.pass, false);
  assert.equal(r.band, 'Rejected');
  assert.notEqual(r.points_band, 'Rejected');
});

test('unverified identity fails the identity gate', () => {
  const r = scoreLead(base({ signals: [sig(BUYER, 1)], identity: { status: 'unverified', reason: 'Only one link is known.' } }));
  assert.equal(r.gates.identity.pass, false);
  assert.equal(r.band, 'Rejected');
});

test('WhatsApp counts only when the business shows it publicly', () => {
  const none = { emails: [], whatsappShown: false, instagram: false, facebook: false, linkedin: false };
  assert.equal(scoreLead(base({ routes: none })).gates.contact_route.pass, false);
  const shown = scoreLead(base({ routes: { ...none, whatsappShown: true } }));
  assert.equal(shown.gates.contact_route.pass, true);
  assert.equal(shown.contact, 3);
});

test('freshness gate: a buyer post with no known date fails the evidence gate', () => {
  const r = scoreLead(base({ signals: [sig(BUYER, 2, false)] }));
  assert.equal(r.gates.evidence.pass, false);
  assert.match(r.gates.evidence.reason, /no known post date/);
  assert.equal(r.band, 'Rejected');
  assert.equal(scoreLead(base({ signals: [sig(BUYER, 2, true)] })).gates.evidence.pass, true);
});

test('a customer complaint alone is not enough; with growth news it is', () => {
  const review = { ...sig('Google review of Smile Dental (1 stars, 2026-12-01): "I called five times and nobody answered the phone"', 4), platform: 'maps' };
  assert.equal(review.cls, 'C');
  const alone = scoreLead(base({ signals: [review] }));
  assert.equal(alone.gates.evidence.pass, false);
  assert.match(alone.gates.evidence.reason, /complaint alone is not enough/);
  const growth = { ...sig('Website of Smile Dental: "Our new branch in Ntinda is now open"', 10), platform: 'website' };
  assert.equal(growth.cls, 'D');
  assert.equal(scoreLead(base({ signals: [review, growth] })).gates.evidence.pass, true);
});
