/**
 * Social post search (v4.4 Phase 2, Tier 1 and 2 by permitted route).
 *
 * TikTok, Reddit and LinkedIn have no API PAL may use for this, and Meta's
 * APIs need App Review first. v4.4's permitted route meanwhile: "web search
 * finds public business posts; Jonathan confirms each one before it becomes
 * evidence". So this connector searches Google (through Apify's approved
 * Google Search Actor) for public posts on each platform, and every result
 * waits in the review list. Nothing is stored as evidence until confirmed.
 */
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import { APPROVED_ACTORS, runApifyActor } from './apify';
import type { BudgetGuard } from '../budgetGuard';
import type { ConnectorStatus, DiscoveredItem, DiscoveryConnector, DiscoveryQuery } from './connectors';

/** Platforms in v4.4 priority order, with the part of the site that holds public posts. */
export const SOCIAL_SITES = [
  { platform: 'instagram', site: 'instagram.com', host: /(^|\.)instagram\.com$/, suffix: / [|•·-] Instagram.*$/i },
  { platform: 'facebook', site: 'facebook.com', host: /(^|\.)facebook\.com$/, suffix: / [|•·-] Facebook.*$/i },
  { platform: 'tiktok', site: 'tiktok.com', host: /(^|\.)tiktok\.com$/, suffix: / [|•·-] TikTok.*$/i },
  { platform: 'linkedin', site: 'linkedin.com/posts', host: /(^|\.)linkedin\.com$/, suffix: / [|•·-] LinkedIn.*$/i },
  { platform: 'reddit', site: 'reddit.com', host: /(^|\.)reddit\.com$/, suffix: / [|•·-] r\/.*$| : r\/\w+$/i },
] as const;

/** Estimated Apify cost: about $0.005 a results page, plus the run itself. */
const COST_PER_QUERY_USD = 0.01;
const COST_PER_RUN_USD = 0.01;

interface SearchPage {
  searchQuery?: { term?: string };
  organicResults?: Array<{ title?: string; url?: string; description?: string; date?: string }>;
}

/** Best guess at the business name from a search result title; Jonathan corrects it when confirming. */
export function guessName(title: string, suffix: RegExp): string {
  let t = title.replace(suffix, '').trim();
  t = t.replace(/\s*\(@[^)]*\)\s*/g, ' ').trim();
  t = t.split(/ on (Instagram|TikTok|Facebook|LinkedIn)\b/i)[0].trim();
  t = t.split(/\s+[|•·]\s+/)[0].trim();
  return t.replace(/^["“]|["”:]$/g, '').slice(0, 160);
}

export class SocialSearchConnector implements DiscoveryConnector {
  id = 'social_search';
  reviewFirst = true;

  constructor(
    private token = process.env.APIFY_TOKEN?.trim() ?? '',
    private fetchImpl: typeof fetch = fetch,
    private guard?: Pick<BudgetGuard, 'charge'>
  ) {}

  status(): ConnectorStatus {
    return {
      id: this.id,
      name: 'Social post search (Instagram, Facebook, TikTok, LinkedIn, Reddit)',
      tier: 1,
      active: Boolean(this.token),
      note: this.token
        ? 'Searches Google for public posts on each platform through Apify. You confirm each post before it becomes a lead.'
        : 'Add APIFY_TOKEN on the server to switch on (Apify free plan, $5/month).',
    };
  }

  queriesFor(query: DiscoveryQuery): Array<{ term: string; platform: string }> {
    const country = getCountryProfile(query.country);
    const industry = getIndustryProfile(query.niche);
    if (!country || !industry) throw new Error('Unknown country or niche.');
    const place = query.city?.trim() || country.name;
    const term = industry.search_terms[0];
    return SOCIAL_SITES.map((s) => ({ platform: s.platform, term: `site:${s.site} "${term}" "${place}"` }));
  }

  async discover(query: DiscoveryQuery, signal?: AbortSignal): Promise<DiscoveredItem[]> {
    const queries = this.queriesFor(query);
    const country = getCountryProfile(query.country)!;
    const perQuery = Math.min(Math.max(query.maxResults ?? 10, 1), 10);
    const pages = await runApifyActor<SearchPage>({
      token: this.token,
      actor: APPROVED_ACTORS.googleSearch,
      input: {
        queries: queries.map((q) => q.term).join('\n'),
        resultsPerPage: perQuery,
        maxPagesPerQuery: 1,
        countryCode: country.code.toLowerCase(),
        languageCode: 'en',
        mobileResults: false,
      },
      estimatedCostUsd: COST_PER_RUN_USD + COST_PER_QUERY_USD * queries.length,
      purpose: `social search ${query.niche} ${query.country}`,
      fetchImpl: this.fetchImpl,
      guard: this.guard,
      signal,
    });

    const seen = new Set<string>();
    const items: DiscoveredItem[] = [];
    for (const page of pages) {
      const term = page.searchQuery?.term ?? '';
      const q = queries.find((x) => x.term === term);
      for (const r of page.organicResults ?? []) {
        if (!r.url || seen.has(r.url)) continue;
        let host: string;
        try {
          host = new URL(r.url).hostname.toLowerCase();
        } catch {
          continue;
        }
        const site = SOCIAL_SITES.find((s) => s.host.test(host));
        // Only posts on the platform that was searched; anything else is noise.
        if (!site || (q && site.platform !== q.platform)) continue;
        seen.add(r.url);
        items.push({
          business_name: guessName(r.title ?? '', site.suffix) || '(name not shown)',
          source_url: r.url,
          identity_links: [],
          excerpt: `${(r.title ?? '').trim()}${r.description ? ` — ${r.description.trim()}` : ''}`.slice(0, 1000),
          platform: site.platform,
          query: term.slice(0, 300),
        });
      }
    }
    return items;
  }
}
