import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntent, intentExpiry, ownerVoice, wantsToImprove } from './intent';
import { PART_MAX, scoreOpportunity, tierFor, type OpportunityInput } from './opportunity';
import type { ScoreSignal } from './score';

const now = new Date('2026-12-05T10:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function sig(text: string, age: number, platform = 'facebook', dateKnown = true): ScoreSignal {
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
    source_url: `https://example.org/${platform}/${age}`,
    platform,
    specificity: r.specificity,
    specifics: r.specifics,
    urgent: r.urgent,
    procurement: r.procurement,
    ownerVoice: ownerVoice(text),
    motivation: wantsToImprove(text),
  };
}

function base(over: Partial<OpportunityInput> = {}): OpportunityInput {
  return {
    now,
    country: 'UG',
    countryActive: true,
    identity: { status: 'probable', reason: 'Listed on Google Maps.' },
    signals: [],
    decisionMaker: null,
    routes: { emails: ['hello@clinic.ug'], whatsappShown: true, instagram: false, facebook: false, linkedin: false },
    founderConfirmed: true,
    focusIndustry: true,
    place: { branches: 1, reviews_count: 30, rating: 4.5, maps_url: 'https://maps.google.com/?cid=1' },
    website: { reachable: true, online_booking: false, live_chat: false, booking_tools: [], url: 'https://clinic.ug/' },
    competition: null,
    ...over,
  };
}

const GROWTH = 'Website of Smile Dental: "Our new branch in Ntinda is now open"';
const MOTIVE = "We're working to streamline our appointment booking so patients wait less.";
const BUYER = 'I run a dental clinic in Kampala and I am looking for someone to set up a WhatsApp booking system that connects to our CRM. Budget $800.';
const REVIEW = 'Google review of Smile Dental (1 stars, 2026-12-01): "I called five times and nobody answered the phone"';

test('the eight parts never exceed the blueprint weights and add up to 100', () => {
  assert.equal(Object.values(PART_MAX).reduce((a, b) => a + b, 0), 100);
  const r = scoreOpportunity(base({ signals: [sig(BUYER, 1), sig(GROWTH, 5, 'website')], place: { branches: 3, reviews_count: 120, rating: 4.6, maps_url: 'm' }, decisionMaker: { name: 'Dr Jane Okello', role: 'Owner', source: 'https://clinic.ug/about' }, competition: { providers: 0, provider_chosen: false, open_status: 'open' } }));
  for (const [k, v] of Object.entries(r.points)) assert.ok(v <= PART_MAX[k as keyof typeof PART_MAX], `${k} ${v}`);
  assert.ok(r.total >= 80, `total ${r.total}`);
  assert.equal(r.tier, 'Priority for review');
  assert.equal(r.ready, true);
  for (const [k, why] of Object.entries(r.explanations)) assert.ok(why.length > 8, `${k} has no reason`);
});

test('a growing clinic that says it wants to improve booking qualifies without asking for a provider', () => {
  const r = scoreOpportunity(base({ signals: [sig(GROWTH, 9, 'website'), sig(MOTIVE, 4, 'linkedin')] }));
  assert.equal(r.areas.growth.level, 'strong');
  assert.equal(r.areas.motivation.level, 'strong');
  assert.equal(r.areas.problem.level, 'supporting'); // website gap, an inference
  assert.match(r.areas.problem.reason, /^Likely, because/);
  assert.equal(r.gates_passed, true);
  assert.equal(r.points.readiness, 5);
});

test('unknown is the default and is said, never guessed', () => {
  const r = scoreOpportunity(base({ website: null, place: null, signals: [sig(BUYER, 2)] }));
  assert.equal(r.areas.capacity.level, 'unknown');
  assert.equal(r.areas.growth.level, 'unknown');
  assert.match(r.explanations.capacity, /Unknown\./);
  assert.equal(r.ready, false); // motivation strong but capacity unknown
});

test('a provider already chosen is contradictory and blocks the lead', () => {
  const r = scoreOpportunity(base({ signals: [sig(BUYER, 2)], competition: { providers: 6, provider_chosen: true, open_status: 'closed' } }));
  assert.equal(r.areas.motivation.level, 'contradictory');
  assert.equal(r.gates.readiness.pass, false);
  assert.equal(r.band, 'Rejected');
  assert.equal(r.points.competition, 0);
  assert.equal(r.points.readiness, 0);
});

test('reviews: two recent complaints are strong problem evidence, but reviews alone still fail the evidence gate', () => {
  const r = scoreOpportunity(base({ signals: [sig(REVIEW, 3, 'maps'), sig(REVIEW.replace('five', 'six'), 6, 'maps')] }));
  assert.equal(r.areas.problem.level, 'strong');
  assert.equal(r.gates.evidence.pass, false);
  assert.equal(r.band, 'Rejected');
});

test('capacity: branches and paid software are strong, steady reviews supporting', () => {
  assert.equal(scoreOpportunity(base({ place: { branches: 2, reviews_count: 10, rating: 4, maps_url: 'm' } })).areas.capacity.level, 'strong');
  assert.equal(scoreOpportunity(base({ website: { reachable: true, online_booking: true, live_chat: false, booking_tools: ['Calendly'], url: 'u' } })).areas.capacity.level, 'strong');
  assert.equal(scoreOpportunity(base({ place: { branches: 1, reviews_count: 80, rating: 4, maps_url: 'm' } })).areas.capacity.level, 'supporting');
});

test('competition: few providers score, saturated scores nothing, unknown gets timing only', () => {
  const one = scoreOpportunity(base({ signals: [sig(BUYER, 2)], competition: { providers: 1, provider_chosen: false, open_status: 'open' } }));
  assert.equal(one.points.competition, 5);
  const two = scoreOpportunity(base({ signals: [sig(BUYER, 2)], competition: { providers: 2, provider_chosen: false, open_status: 'open' } }));
  assert.equal(two.points.competition, 5); // low: 0-2
  const high = scoreOpportunity(base({ signals: [sig(BUYER, 2)], competition: { providers: 8, provider_chosen: false, open_status: 'open' } }));
  assert.equal(high.points.competition, 1);
  const many = scoreOpportunity(base({ signals: [sig(BUYER, 2)], competition: { providers: 20, provider_chosen: false, open_status: 'open' } }));
  assert.equal(many.points.competition, 0);
  assert.match(many.explanations.competition, /saturated/);
  assert.equal(scoreOpportunity(base({ signals: [sig(BUYER, 2)] })).points.competition, 2);
  assert.equal(scoreOpportunity(base({ signals: [sig(BUYER, 20)] })).points.competition, 0);
});

test('tiers follow the blueprint', () => {
  assert.deepEqual([90, 80, 70, 55, 40].map(tierFor), ['Priority for review', 'Priority for review', 'Investigate further', 'Monitor', 'Deprioritise']);
});
