import test from 'node:test';
import assert from 'node:assert/strict';
import { runApifyActor, APPROVED_ACTORS } from './apify';
import { SocialSearchConnector, guessName } from './socialSearch';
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

test('social search is off without a token, and tier 1 with it', () => {
  assert.equal(new SocialSearchConnector('').status().active, false);
  const on = new SocialSearchConnector('t').status();
  assert.equal(on.active, true);
  assert.equal(on.tier, 1);
  assert.equal(new SocialSearchConnector('t').reviewFirst, true);
});

test('social search looks for problem posts: front-desk hiring and customers who cannot get through', () => {
  const q = new SocialSearchConnector('t').queriesFor({ niche: 'dental', country: 'UG', city: 'Kampala' });
  assert.deepEqual(q.map((x) => x.platform), ['facebook', 'instagram', 'linkedin', 'tiktok', 'reddit', 'facebook']);
  assert.match(q[0].term, /^site:facebook.com .*receptionist.*dentist "Kampala"$/);
  assert.match(q[4].term, /^site:reddit.com .*"no one answers".*dentist "Kampala"$/);
  assert.deepEqual(q.map((x) => x.aim), ['hiring', 'hiring', 'hiring', 'hiring', 'complaint', 'complaint']);
});

test('social search keeps only posts on the platform searched', async () => {
  const { impl } = fakeFetch([
    {
      searchQuery: { term: new SocialSearchConnector('t').queriesFor({ niche: 'dental', country: 'UG', city: 'Kampala' })[3].term },
      organicResults: [
        { title: 'Smile Clinic (@smileclinicug) | TikTok', url: 'https://www.tiktok.com/@smileclinicug/video/1', description: 'We are hiring a receptionist' },
        { title: 'Some blog', url: 'https://blog.example.com/dentists' },
        { title: 'Smile Clinic (@smileclinicug) | TikTok', url: 'https://www.tiktok.com/@smileclinicug/video/1' },
      ],
    },
  ]);
  const { guard, charges } = fakeGuard();
  const items = await new SocialSearchConnector('t', impl, guard).discover({ niche: 'dental', country: 'UG', city: 'Kampala' });
  assert.equal(items.length, 1);
  assert.equal(items[0].platform, 'tiktok');
  assert.equal(items[0].business_name, 'Smile Clinic');
  assert.match(items[0].excerpt, /hiring a receptionist/);
  assert.ok((charges[0].costUsd ?? 0) > 0);
});

test('business names are cleaned from search titles', () => {
  assert.equal(guessName('Victoria Dental on Instagram: "Book now"', / [|•·-] Instagram.*$/i), 'Victoria Dental');
  assert.equal(guessName('Smile Clinic | Kampala | Facebook', / [|•·-] Facebook.*$/i), 'Smile Clinic');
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
