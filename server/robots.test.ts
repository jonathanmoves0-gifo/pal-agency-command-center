import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAL_USER_AGENT,
  clearRobotsCache,
  isAllowedByRobots,
  isPathAllowed,
  parseRobotsTxt,
  policyFromFetch,
} from './robots';

test('PAL identifies itself honestly, not as a browser', () => {
  assert.match(PAL_USER_AGENT, /^PALBot\/1\.0 \(\+https?:\/\/.+\)$/);
  assert.doesNotMatch(PAL_USER_AGENT, /Mozilla|Chrome|Safari/);
});

test('parseRobotsTxt uses the PALBot group over the * group', () => {
  const policy = parseRobotsTxt(`
User-agent: *
Disallow: /

User-agent: PALBot
Disallow: /private
`);
  assert.equal(isPathAllowed(policy, '/about'), true);
  assert.equal(isPathAllowed(policy, '/private/x'), false);
});

test('parseRobotsTxt falls back to * and supports grouped agents', () => {
  const policy = parseRobotsTxt(`
User-agent: Googlebot
User-agent: *
Disallow: /admin # staff only
Allow: /admin/public
`);
  assert.equal(isPathAllowed(policy, '/admin/settings'), false);
  assert.equal(isPathAllowed(policy, '/admin/public/page'), true);
  assert.equal(isPathAllowed(policy, '/contact'), true);
});

test('isPathAllowed: longest match wins, wildcards and $ anchors work, empty Disallow allows all', () => {
  const policy = parseRobotsTxt(`
User-agent: *
Disallow: /*.pdf$
Disallow: /search?
Disallow:
`);
  assert.equal(isPathAllowed(policy, '/files/brochure.pdf'), false);
  assert.equal(isPathAllowed(policy, '/files/brochure.pdf?x=1'), true);
  assert.equal(isPathAllowed(policy, '/search?q=dentist'), false);
  assert.equal(isPathAllowed(policy, '/'), true);
});

test('policyFromFetch follows RFC 9309: 4xx allows all, 5xx or no answer disallows all', () => {
  assert.equal(isPathAllowed(policyFromFetch(404, ''), '/anything'), true);
  assert.equal(isPathAllowed(policyFromFetch(503, ''), '/anything'), false);
  assert.equal(isPathAllowed(policyFromFetch(null, ''), '/anything'), false);
});

test('isAllowedByRobots fetches robots.txt once per origin and caches it', async () => {
  clearRobotsCache();
  let calls = 0;
  const fetchRobots = async () => {
    calls++;
    return { status: 200, text: 'User-agent: *\nDisallow: /team' };
  };
  assert.equal(await isAllowedByRobots(new URL('https://clinic.example/contact'), fetchRobots), true);
  assert.equal(await isAllowedByRobots(new URL('https://clinic.example/team'), fetchRobots), false);
  assert.equal(calls, 1);
});
