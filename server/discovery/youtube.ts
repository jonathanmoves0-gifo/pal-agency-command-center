/**
 * YouTube connector: official YouTube Data API v3 (free, 10,000 units/day;
 * search has its own allowance of 100 calls/day). Finds recent videos posted
 * by local businesses in a niche, and uses the channel as the business.
 *
 * Needs YOUTUBE_API_KEY (an API key from the PAL Google Cloud project with
 * "YouTube Data API v3" enabled).
 */
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import type { ConnectorStatus, DiscoveredItem, DiscoveryConnector, DiscoveryQuery } from './connectors';

const API = 'https://www.googleapis.com/youtube/v3';
const DAILY_SEARCH_LIMIT = Number(process.env.PAL_YOUTUBE_DAILY_SEARCHES) || 90;

type Fetch = typeof fetch;

interface SearchItem {
  id?: { videoId?: string };
  snippet?: { channelId?: string; channelTitle?: string; title?: string; description?: string; publishedAt?: string };
}

export class YouTubeConnector implements DiscoveryConnector {
  id = 'youtube';
  private searchesToday = 0;
  private day = '';

  constructor(
    private apiKey = process.env.YOUTUBE_API_KEY?.trim() ?? '',
    private fetchImpl: Fetch = fetch
  ) {}

  status(): ConnectorStatus {
    return {
      id: this.id,
      name: 'YouTube',
      tier: 2,
      active: Boolean(this.apiKey),
      note: this.apiKey
        ? `Official API. ${Math.max(0, DAILY_SEARCH_LIMIT - this.searchesUsedToday())} searches left today.`
        : 'Add YOUTUBE_API_KEY on the server to switch on (free).',
    };
  }

  private searchesUsedToday(now = new Date()): number {
    const today = now.toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.searchesToday = 0;
    }
    return this.searchesToday;
  }

  async discover(query: DiscoveryQuery, signal?: AbortSignal): Promise<DiscoveredItem[]> {
    if (!this.apiKey) throw new Error('YouTube is not switched on: YOUTUBE_API_KEY is missing.');
    const country = getCountryProfile(query.country);
    const industry = getIndustryProfile(query.niche);
    if (!country || !industry) throw new Error('Unknown country or niche.');
    if (this.searchesUsedToday() >= DAILY_SEARCH_LIMIT) {
      throw new Error('YouTube daily search allowance used up. It resets at midnight UTC.');
    }

    const place = query.city?.trim() || country.name;
    const publishedAfter = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const params = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      q: `${industry.search_terms[0]} ${place}`,
      regionCode: country.code,
      publishedAfter,
      order: 'date',
      maxResults: String(Math.min(Math.max(query.maxResults ?? 15, 1), 25)),
      key: this.apiKey,
    });

    this.searchesToday++;
    const res = await this.fetchImpl(`${API}/search?${params}`, { signal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`YouTube search failed (${res.status}). ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as { items?: SearchItem[] };

    // One item per channel: the newest video is the freshest signal.
    const byChannel = new Map<string, DiscoveredItem>();
    for (const item of data.items ?? []) {
      const s = item.snippet;
      const videoId = item.id?.videoId;
      if (!s?.channelId || !videoId || byChannel.has(s.channelId)) continue;
      const name = (s.channelTitle ?? '').trim();
      if (!name) continue;
      byChannel.set(s.channelId, {
        business_name: name.slice(0, 160),
        source_url: `https://www.youtube.com/watch?v=${videoId}`,
        identity_links: [`https://www.youtube.com/channel/${s.channelId}`],
        excerpt: `Video "${(s.title ?? '').trim()}"${s.description ? `: ${s.description.trim()}` : ''}`.slice(0, 1000),
        published_date: s.publishedAt,
      });
    }
    return [...byChannel.values()];
  }
}
