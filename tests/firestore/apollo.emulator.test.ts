/**
 * Apollo company lookup: stores what Apollo knows as an "indication"
 * evidence record, never merges businesses on Apollo's links, and needs the
 * business's website. Runs on the emulator with a fake Apollo.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setDbForTesting } from '../../server/firestore/db';
import { captureBusiness } from '../../server/discovery/capture';
import { ApolloClient, lookupBusinessOnApollo, summarise } from '../../server/enrichment/apollo';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'run through `npm run test:firestore`');

const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'pal-rules-test' }));
const guard = { charge: async () => ({}) as never };

function fakeApollo(body: unknown, status = 200) {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { client: new ApolloClient('test-key', impl, guard), calls };
}

before(async () => {
  setDbForTesting(db);
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

const org = {
  id: 'org1',
  name: 'Victoria Dental',
  website_url: 'https://victoriadental.ug',
  linkedin_url: 'https://www.linkedin.com/company/victoria-dental',
  facebook_url: 'https://www.facebook.com/victoriadental',
  primary_phone: { number: '+256 700 000000' },
  industry: 'medical practice',
  estimated_num_employees: 12,
};

test('summary is plain English and marked as third-party data', () => {
  const s = summarise(org);
  assert.match(s, /about 12 staff/);
  assert.match(s, /phone: \+256/);
  assert.match(s, /Third-party data/);
});

test('lookup stores an indication evidence record and merges nothing', async () => {
  const r0 = await captureBusiness(
    { link: 'https://victoriadental.ug', business_name: 'Victoria Dental', country: 'UG', niche: 'dental', what_you_saw: 'Website has no booking form' },
    { actor: 'owner@pal.example' }
  );
  const keysBefore = (await db.collection('businesses').doc(r0.business_id).get()).get('identity_keys');

  const { client, calls } = fakeApollo({ organization: org });
  const r = await lookupBusinessOnApollo(r0.business_id, { client });
  assert.equal(r.found, true);
  assert.match(calls[0], /organizations\/enrich\?domain=victoriadental\.ug/);

  const ev = (await db.collection('evidence_records').doc(r.evidence_id!).get()).data()!;
  assert.equal(ev.platform, 'apollo');
  assert.equal(ev.kind, 'indication');
  assert.match(ev.excerpt, /LinkedIn: https:\/\/www\.linkedin\.com\/company\/victoria-dental/);
  // Apollo's links are not used as identity.
  assert.deepEqual((await db.collection('businesses').doc(r0.business_id).get()).get('identity_keys'), keysBefore);
});

test('no Apollo data stores nothing', async () => {
  const biz = (await db.collection('businesses').limit(1).get()).docs[0];
  const before = (await db.collection('evidence_records').get()).size;
  const { client } = fakeApollo({});
  const r = await lookupBusinessOnApollo(biz.id, { client });
  assert.equal(r.found, false);
  assert.equal((await db.collection('evidence_records').get()).size, before);
});

test('a business without a website is refused before calling Apollo', async () => {
  const r0 = await captureBusiness(
    { link: 'https://www.instagram.com/smileclinicug/', business_name: 'Smile Clinic', country: 'UG', niche: 'dental', what_you_saw: 'Books only by DM' },
    { actor: 'owner@pal.example' }
  );
  const { client, calls } = fakeApollo({ organization: org });
  await assert.rejects(() => lookupBusinessOnApollo(r0.business_id, { client }), /website/);
  assert.equal(calls.length, 0);
});
