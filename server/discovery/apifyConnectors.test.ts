import test from 'node:test';
import assert from 'node:assert/strict';
import { runApifyActor, APPROVED_ACTORS } from './apify';
import { IntentSearchConnector, intentQueries, platformOf } from './intentSearch';
import { GoogleMapsConnector } from './googleMaps';
import { BudgetExceededError } from '../budgetGuard';

function fakeFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function fakeGuard() {
  const charges: Array<{ provider: string; costUsd?: number }> = [];
  return {
    charges,
    guard: {
      charge: async (o: { provider: string; costUsd?: number }) => {
        charges.push(o);
        return {} as never;
      },
    },
  };
}

test('Apify runs only approved Actors and charges the budget guard first', async () => {
  const { impl, calls } = fakeFetch([{ a: 1 }]);
  const { guard, charges } = fakeGuard();
  const out = await runApifyActor({
    token: 't',
    actor: APPROVED_ACTORS.googleSearch,
    input: {},
    estimatedCostUsd: 0.04,
    purpose: 'test',
    fetchImpl: impl,
    guard,
  });
  assert.deepEqual(out, [{ a: 1 }]);
  assert.deepEqual(charges.map((c) => [c.provider, c.costUsd]), [['apify', 0.04]]);
  assert.match(calls[0].url, /acts\/apify~google-search-scraper\/run-sync-get-dataset-items\?/);
  // Token goes in a header, never in the URL.
  assert.doesNotMatch(calls[0].url, /token=/);
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer t');

  await assert.rejects(
    () => runApifyActor({ token: 't', actor: 'someone~else' as never, input: {}, estimatedCostUsd: 0, purpose: 'x', fetchImpl: impl, guard }),
    /not on PAL's approved list/
  );
});

test('Apify does not run when the budget guard refuses', async () => {
  const { impl, calls } = fakeFetch([]);
  const guard = { charge: async () => { throw new BudgetExceededError('cap'); } };
  await assert.rejects(
    () => runApifyActor({ token: 't', actor: APPROVED_ACTORS.googleMaps, input: {}, estimatedCostUsd: 1, purpose: 'x', fetchImpl: impl, guard }),
    BudgetExceededError
  );
  assert.equal(calls.length, 0);
});

test('intent search is off without a token, tier 1 with it, and always review-first', () => {
  assert.equal(new IntentSearchConnector('').status().active, false);
  const on = new IntentSearchConnector('t').status();
  assert.equal(on.active, true);
  assert.equal(on.tier, 1);
  assert.equal(new IntentSearchConnector('t').reviewFirst, true);
});

test('intent search looks for buyers, procurement, vendor evaluation and problems; never receptionist hiring', () => {
  const now = new Date('2026-12-04T00:00:00Z');
  const af = intentQueries('automation', 'africa', now);
  assert.deepEqual(af.map((x) => x.campaign), ['buyer', 'buyer', 'buyer', 'procurement', 'evaluation', 'problem']);
  assert.deepEqual(af.slice(0, 3).map((x) => x.platform), ['facebook', 'linkedin', 'reddit']);
  for (const q of af) {
    assert.match(q.term, /after:2026-10-05$/, 'only the last 60 days');
    assert.match(q.term, /Uganda/);
    assert.doesNotMatch(q.term, /receptionist|vacancy|hiring"/i);
  }
  assert.match(af[0].term, /"looking for".*"CRM"/);
  assert.match(af[3].term, /"request for proposal"/);
  // Digital has no problem-aware search; international has no African place names.
  assert.equal(intentQueries('digital', 'international', now).some((q) => q.campaign === 'problem'), false);
  assert.doesNotMatch(intentQueries('intelligence', 'international', now)[0].term, /Uganda|Kenya/);
});

test('intent search keeps dates, platform and campaign, and charges the budget guard', async () => {
  const now = new Date();
  const q = intentQueries('digital', 'africa', now);
  const { impl } = fakeFetch([
    {
      searchQuery: { term: q[3].term },
      organicResults: [
        { title: 'Expression of Interest – Website Design', url: 'https://www.nigeriantenders.com/p/1', description: 'Closing date: 13 December 2026', date: '2026-12-03T05:08:52.946Z' },
        { title: 'Expression of Interest – Website Design', url: 'https://www.nigeriantenders.com/p/1' },
      ],
    },
    { searchQuery: { term: q[0].term }, organicResults: [{ title: 'Looking for a web developer', url: 'https://www.facebook.com/groups/1/posts/2/' }] },
  ]);
  const { guard, charges } = fakeGuard();
  const items = await new IntentSearchConnector('t', impl, guard).discover({ niche: 'general', country: '', service: 'digital', market: 'africa' });
  assert.equal(items.length, 2);
  assert.equal(items[0].platform, 'website');
  assert.equal(items[0].campaign, 'procurement');
  assert.equal(items[0].published_date, '2026-12-03T05:08:52.946Z');
  assert.equal(items[1].platform, 'facebook');
  assert.equal(items[1].service, 'digital');
  assert.ok((charges[0].costUsd ?? 0) > 0);
  assert.equal(platformOf('https://old.reddit.com/r/x/comments/1'), 'reddit');
});

test('Google Maps is tier 3 (last) and turns listings into identified businesses', async () => {
  const maps = new GoogleMapsConnector('t');
  assert.equal(maps.status().tier, 3);
  assert.match(maps.status().note, /Last resort/);

  const { impl } = fakeFetch([
    { title: 'Victoria Dental', placeId: 'ChIJabc1234567', website: 'https://victoriadental.ug', phone: '+256 700 000000', totalScore: 4.5, reviewsCount: 12 },
    { title: 'Closed Clinic', placeId: 'ChIJclosed0001', permanentlyClosed: true },
    { title: 'No Id Clinic' },
  ]);
  const { guard } = fakeGuard();
  const items = await new GoogleMapsConnector('t', impl, guard).discover({ niche: 'dental', country: 'UG', city: 'Kampala' });
  assert.equal(items.length, 1);
  assert.match(items[0].source_url, /query_place_id=ChIJabc1234567/);
  assert.deepEqual(items[0].identity_links, ['https://victoriadental.ug']);
  assert.match(items[0].excerpt, /Phone: \+256/);
});
