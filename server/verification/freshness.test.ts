import test from 'node:test';
import assert from 'node:assert/strict';
import { closedWording, dateFromSnippet, dateFromUrl, datesFromHtml, freshness, parseWrittenDate } from './freshness';

const now = new Date('2026-12-05T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);

test('buyer requests: hot 0-3 days, warm to 7, cooling to 14, old to 30, then expired', () => {
  const band = (d: number) => freshness({ kind: 'buyer', published: ago(d), dateSource: 'url_id', now }).band;
  assert.deepEqual([0, 3, 4, 7, 8, 14, 15, 30, 31].map(band), ['hot', 'hot', 'warm', 'warm', 'cooling', 'cooling', 'old', 'old', 'expired']);
  assert.equal(freshness({ kind: 'buyer', published: ago(2), dateSource: 'url_id', now }).active, true);
  assert.equal(freshness({ kind: 'buyer', published: ago(10), dateSource: 'url_id', now }).active, false);
});

test('growth news stays relevant longer than a request', () => {
  const band = (d: number) => freshness({ kind: 'growth', published: ago(d), dateSource: 'page', now }).band;
  assert.deepEqual([10, 25, 45, 61].map(band), ['hot', 'warm', 'cooling', 'expired']);
});

test('an unknown date is never hot, and a search date is not proof', () => {
  const u = freshness({ kind: 'buyer', published: null, now });
  assert.equal(u.band, 'unknown');
  assert.equal(u.active, false);
  const s = freshness({ kind: 'buyer', published: ago(1), dateSource: 'search', now });
  assert.equal(s.band, 'hot');
  assert.equal(s.proven, false);
  assert.match(s.reason, /confirm it on the post/);
});

test('a newer update renews an old request', () => {
  const f = freshness({ kind: 'buyer', published: ago(40), lastBuyerActivity: ago(2), dateSource: 'founder', now });
  assert.equal(f.band, 'hot');
  assert.match(f.reason, /Last activity 2 days ago/);
});

test('tenders follow their deadline; closed means expired', () => {
  assert.equal(freshness({ kind: 'tender', published: null, deadline: new Date('2026-12-30'), now }).band, 'hot');
  assert.equal(freshness({ kind: 'tender', published: null, deadline: new Date('2026-12-09'), now }).band, 'warm');
  assert.equal(freshness({ kind: 'tender', published: null, deadline: new Date('2026-11-20'), now }).band, 'expired');
  assert.equal(freshness({ kind: 'buyer', published: ago(1), closed: true, now }).band, 'expired');
});

test('post IDs carry their own dates', () => {
  // Real LinkedIn post from the 4 Dec 2026 search, posted 20 Nov 2026.
  const li = dateFromUrl('https://www.linkedin.com/posts/jonathan-browne-project-casting_im-looking-for-an-ai-automation-specialist-activity-7529620007912120320-XHzj');
  assert.equal(li?.toISOString().slice(0, 10), '2026-11-20');
  assert.equal(dateFromUrl('https://www.facebook.com/groups/1/posts/2/'), null);
});

test('written dates in snippets and pages', () => {
  assert.equal(parseWrittenDate('3 days ago', now)?.toISOString().slice(0, 10), '2026-12-02');
  assert.equal(parseWrittenDate('Nov 20, 2026', now)?.toISOString().slice(0, 10), '2026-11-20');
  assert.equal(parseWrittenDate('20 November 2026', now)?.toISOString().slice(0, 10), '2026-11-20');
  assert.equal(dateFromSnippet('Title — 2 days ago — I need a CRM', now)?.toISOString().slice(0, 10), '2026-12-03');
  assert.equal(dateFromSnippet('Title — I need a CRM for my clinic', now), null);
  const html = '<meta property="article:published_time" content="2026-11-28T08:00:00Z"><script type="application/ld+json">{"dateModified":"2026-12-01"}</script>';
  const d = datesFromHtml(html, now);
  assert.equal(d.published?.toISOString().slice(0, 10), '2026-11-28');
  assert.equal(d.modified?.toISOString().slice(0, 10), '2026-12-01');
  // A date in the future is a misread, not a date.
  assert.equal(datesFromHtml('<time datetime="2031-01-01">', now).published, null);
});

test('closed wording is caught', () => {
  assert.ok(closedWording('Update: thanks everyone, we have found someone'));
  assert.ok(closedWording('Applications are now closed'));
  assert.equal(closedWording('Still looking for a web developer'), null);
});
