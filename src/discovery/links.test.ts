import test from 'node:test';
import assert from 'node:assert/strict';
import { identityKeysFor, parseLink } from './links';

test('websites are identified by normalised domain', () => {
  const p = parseLink('https://www.VictoriaDental.ug/contact?x=1#top');
  assert.equal(p.platform, 'website');
  assert.equal(p.domain, 'victoriadental.ug');
  assert.deepEqual(p.identityKeys, ['domain:victoriadental.ug']);
  assert.equal(parseLink('victoriadental.ug').domain, 'victoriadental.ug');
});

test('social profiles and posts with a handle give the same identity key', () => {
  assert.deepEqual(parseLink('https://www.instagram.com/VictoriaDental/').identityKeys, ['instagram:victoriadental']);
  const reel = parseLink('https://instagram.com/victoriadental/reel/abc123');
  assert.equal(reel.kind, 'post');
  assert.deepEqual(reel.identityKeys, ['instagram:victoriadental']);
  assert.deepEqual(parseLink('https://www.tiktok.com/@kampalaplumbers/video/7312').identityKeys, ['tiktok:kampalaplumbers']);
  assert.deepEqual(parseLink('https://m.facebook.com/VictoriaDentalUG').identityKeys, ['facebook:victoriadentalug']);
  assert.deepEqual(parseLink('https://twitter.com/clinic_ug/status/1').identityKeys, ['x:clinic_ug']);
  assert.deepEqual(parseLink('https://www.linkedin.com/company/victoria-dental/').identityKeys, ['linkedin:victoria-dental']);
  assert.deepEqual(parseLink('https://www.youtube.com/@VictoriaDental').identityKeys, ['youtube:victoriadental']);
});

test('posts that do not reveal the account give no identity key', () => {
  const p = parseLink('https://www.instagram.com/p/C9xYz/');
  assert.equal(p.platform, 'instagram');
  assert.equal(p.kind, 'post');
  assert.deepEqual(p.identityKeys, []);
  assert.deepEqual(parseLink('https://www.youtube.com/watch?v=abc').identityKeys, []);
  assert.deepEqual(parseLink('https://www.facebook.com/groups/kampala/posts/1').identityKeys, []);
});

test('maps links with a Google place ID identify the business', () => {
  const p = parseLink('https://www.google.com/maps/search/?api=1&query=Victoria%20Dental&query_place_id=ChIJabc123XYZ_-9');
  assert.equal(p.platform, 'maps');
  assert.deepEqual(p.identityKeys, ['maps:ChIJabc123XYZ_-9']);
});

test('maps links without a place ID are recognised and never used as identity', () => {
  assert.equal(parseLink('https://maps.app.goo.gl/AbCd').platform, 'maps');
  assert.equal(parseLink('https://www.google.com/maps/place/Victoria+Dental').platform, 'maps');
  assert.deepEqual(parseLink('https://www.google.com/maps/place/X').identityKeys, []);
});

test('non-links are rejected', () => {
  assert.throws(() => parseLink('Victoria Dental Kampala'));
  assert.throws(() => parseLink('ftp://example.com/file'));
});

test('identityKeysFor merges keys from several links', () => {
  assert.deepEqual(
    identityKeysFor(['https://victoriadental.ug', 'https://instagram.com/victoriadental', 'https://victoriadental.ug/about', '']),
    ['domain:victoriadental.ug', 'instagram:victoriadental']
  );
});
