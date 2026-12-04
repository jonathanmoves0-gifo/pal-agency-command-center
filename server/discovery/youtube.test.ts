import test from 'node:test';
import assert from 'node:assert/strict';
import { YouTubeConnector } from './youtube';
import { connectorStatuses } from './connectors';

function fakeFetch(body: unknown, status = 200) {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test('YouTube is inactive without an API key and says how to switch it on', async () => {
  const yt = new YouTubeConnector('');
  assert.equal(yt.status().active, false);
  assert.match(yt.status().note, /YOUTUBE_API_KEY/);
  await assert.rejects(() => yt.discover({ niche: 'dental', country: 'UG' }));
});

test('YouTube search builds a local, recent query and keeps one result per channel', async () => {
  const { impl, calls } = fakeFetch({
    items: [
      { id: { videoId: 'v1' }, snippet: { channelId: 'UC1', channelTitle: 'Victoria Dental', title: 'New clinic open', description: 'Book now', publishedAt: '2026-11-30T10:00:00Z' } },
      { id: { videoId: 'v2' }, snippet: { channelId: 'UC1', channelTitle: 'Victoria Dental', title: 'Older video' } },
      { id: { videoId: 'v3' }, snippet: { channelId: 'UC2', channelTitle: 'Smile Kampala', title: 'Whitening offer' } },
      { id: {}, snippet: { channelId: 'UC3', channelTitle: 'Playlist' } },
    ],
  });
  const yt = new YouTubeConnector('test-key', impl);
  const items = await yt.discover({ niche: 'dental', country: 'UG', city: 'Kampala' });

  const url = new URL(calls[0]);
  assert.equal(url.searchParams.get('q'), 'dentist Kampala');
  assert.equal(url.searchParams.get('regionCode'), 'UG');
  assert.ok(url.searchParams.get('publishedAfter'));

  assert.equal(items.length, 2);
  assert.equal(items[0].business_name, 'Victoria Dental');
  assert.equal(items[0].source_url, 'https://www.youtube.com/watch?v=v1');
  assert.deepEqual(items[0].identity_links, ['https://www.youtube.com/channel/UC1']);
  assert.equal(items[0].published_date, '2026-11-30T10:00:00Z');
});

test('YouTube API errors are reported, not hidden', async () => {
  const { impl } = fakeFetch({ error: { message: 'quotaExceeded' } }, 403);
  await assert.rejects(() => new YouTubeConnector('k', impl).discover({ niche: 'dental', country: 'UG' }), /403/);
});

test('connector list puts founder capture first and explains every inactive platform', () => {
  const list = connectorStatuses([new YouTubeConnector('')]);
  assert.equal(list[0].id, 'founder_capture');
  assert.equal(list[0].active, true);
  for (const id of ['instagram', 'facebook', 'tiktok', 'linkedin', 'reddit', 'youtube', 'x']) {
    const s = list.find((c) => c.id === id);
    assert.ok(s, id);
    if (!s!.active) assert.ok(s!.note.length > 10, id);
  }
});
