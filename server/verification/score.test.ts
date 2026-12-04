import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEvidence, expiryDate } from './classifier';
import { bandFor, scoreLead, type ScoreInput } from './score';

const now = new Date('2026-12-05T10:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function base(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    now,
    country: 'UG',
    nicheActive: true,
    nicheName: 'Dental clinics',
    identity: { status: 'verified', reason: 'Website links to the Instagram PAL found.' },
    signals: [],
    website: { url: 'https://clinic.ug', reachable: true, has_booking_tool: false, booking_tools: [], has_live_chat: false },
    hasDomain: true,
    decisionMaker: null,
    routes: { emails: ['hello@clinic.ug'], whatsappShown: false, instagram: true, facebook: false, linkedin: false },
    ...over,
  };
}

const hiring = (age: number) => {
  const date = daysAgo(age);
  return { category: 'hiring' as const, confidence: 0.9, date, expiry: expiryDate('hiring', date), excerpt: 'We are hiring a receptionist', source_url: 'https://instagram.com/p/1', platform: 'instagram' };
};

test('classifier spots hiring, complaints, questions and ads, and ignores plain posts', () => {
  assert.equal(classifyEvidence('We are hiring a front desk receptionist, apply now')?.category, 'hiring');
  assert.equal(classifyEvidence('I called three times and nobody answers the phone')?.category, 'complaint');
  assert.equal(classifyEvidence('How do I book an appointment with you?')?.category, 'social_question');
  assert.equal(classifyEvidence('Book now and get 20% off whitening')?.category, 'ads');
  assert.equal(classifyEvidence('Top Dental Clinic in Kampala, Uganda'), null);
});

test('expiry follows v4.4: hiring 7 days, complaints 14, questions 30', () => {
  const d = new Date('2026-12-01T00:00:00Z');
  assert.equal(expiryDate('hiring', d).toISOString().slice(0, 10), '2026-12-08');
  assert.equal(expiryDate('complaint', d).toISOString().slice(0, 10), '2026-12-15');
  assert.equal(expiryDate('social_question', d).toISOString().slice(0, 10), '2026-12-31');
});

test('bands: A+ 90+, A 80-89, B 65-79, C 50-64, Rejected under 50', () => {
  assert.deepEqual([95, 90, 85, 70, 55, 49].map(bandFor), ['A+', 'A+', 'A', 'B', 'C', 'Rejected']);
});

test('every category has a stated reason, including zero scores', () => {
  const r = scoreLead(base({ signals: [hiring(2)] }));
  for (const k of ['pain', 'freshness', 'solution_fit', 'decision_maker', 'contact', 'commercial'] as const) {
    assert.ok(r.explanations[k].length > 10, `${k} has no reason`);
  }
  assert.match(r.explanations.decision_maker, /never guessed/);
  assert.match(r.explanations.pain, /hiring post on instagram/);
});

test('a strong, fresh, reachable lead scores high and passes every gate', () => {
  const r = scoreLead(base({ signals: [hiring(1)], decisionMaker: { name: 'Dr Jane Okello', role: 'Practice owner', source: 'https://clinic.ug/about' } }));
  // pain 23 (25 × 0.9) + fresh 20 + fit 20 + dm 10 + contact 7 + commercial 3
  assert.equal(r.total, 83);
  assert.equal(r.band, 'A');
  assert.equal(r.gates_passed, true);
});

test('gates override the score: no contact route means Rejected whatever the points', () => {
  const r = scoreLead(base({ signals: [hiring(1)], routes: { emails: [], whatsappShown: false, instagram: false, facebook: false, linkedin: false } }));
  assert.equal(r.gates.contact_route.pass, false);
  assert.equal(r.band, 'Rejected');
  assert.notEqual(r.points_band, 'Rejected');
});

test('expired signals fail the evidence gate and earn no pain or freshness', () => {
  const r = scoreLead(base({ signals: [hiring(10)] }));
  assert.equal(r.gates.evidence.pass, false);
  assert.match(r.gates.evidence.reason, /expired/);
  assert.equal(r.pain, 0);
  assert.equal(r.freshness, 0);
});

test('unverified identity fails the identity gate', () => {
  const r = scoreLead(base({ signals: [hiring(1)], identity: { status: 'unverified', reason: 'Only one link is known.' } }));
  assert.equal(r.gates.identity.pass, false);
  assert.equal(r.band, 'Rejected');
});

test('WhatsApp counts only when the business shows it publicly', () => {
  const hidden = scoreLead(base({ routes: { emails: [], whatsappShown: false, instagram: false, facebook: false, linkedin: false } }));
  const shown = scoreLead(base({ routes: { emails: [], whatsappShown: true, instagram: false, facebook: false, linkedin: false } }));
  assert.equal(hidden.gates.contact_route.pass, false);
  assert.equal(shown.gates.contact_route.pass, true);
  assert.equal(shown.contact, 3);
});

test('a website that already has booking and chat earns no booking-gap points', () => {
  const r = scoreLead(base({ website: { url: 'https://clinic.ug', reachable: true, has_booking_tool: true, booking_tools: ['Calendly'], has_live_chat: true } }));
  assert.equal(r.solution_fit, 5);
  assert.match(r.explanations.solution_fit, /already has online booking \(Calendly\)/);
});
