/**
 * Buying-intent search (PAL Buying Intent Engine).
 *
 * Looks for businesses asking to BUY what PAL sells, one campaign per service
 * line (PAL Automation, PAL Intelligence, PAL Digital) and market (Africa,
 * International):
 *   1. Active buyers on Facebook, LinkedIn and Reddit ("looking for / need someone / recommend")
 *   2. Procurement: RFPs, tenders, expressions of interest, requests for quotation
 *   3. Vendor evaluation: replacing or comparing tools and providers
 *   4. Problem-aware owners (Automation and Intelligence only)
 * Receptionist hiring and ordinary vacancies are no longer searched for.
 *
 * Honest about access: this searches Google's index of public pages through
 * Apify's approved Google Search Actor. It does not log in to or scrape the
 * platforms themselves, and every result waits for the founder's review.
 */
import { activeCountries, type Region } from '../../src/config/profiles';
import { APPROVED_ACTORS, runApifyActor } from './apify';
import type { BudgetGuard } from '../budgetGuard';
import type { ConnectorStatus, DiscoveredItem, DiscoveryConnector, DiscoveryQuery } from './connectors';
import type { PalService } from '../verification/intent';

const COST_PER_QUERY_USD = 0.01;
const COST_PER_RUN_USD = 0.01;
/** Only pages Google dates within this window (Google's after: operator). */
export const LOOKBACK_DAYS = 60;

/** What buyers call each service. */
const SERVICE_WORDS: Record<PalService, string> = {
  automation: '("CRM" OR "HubSpot" OR "Zoho" OR "GoHighLevel" OR "workflow automation" OR "Zapier" OR "booking system" OR "appointment system" OR "integration")',
  intelligence: '("AI automation" OR "AI assistant" OR "AI agent" OR "AI receptionist" OR "chatbot" OR "WhatsApp bot" OR "customer support automation")',
  digital: '("website developer" OR "web developer" OR "web designer" OR "website redesign" OR "ecommerce website" OR "web app" OR "customer portal")',
};
/** Tools people replace or compare, per service. */
const EVALUATION_WORDS: Record<PalService, string> = {
  automation: '("HubSpot" OR "Salesforce" OR "Zoho" OR "GoHighLevel" OR "Pipedrive" OR "Calendly")',
  intelligence: '("chatbot" OR "AI receptionist" OR "Intercom" OR "Tidio" OR "ManyChat")',
  digital: '("website agency" OR "web designer" OR "Wix" OR "WordPress" OR "Shopify")',
};
const ASK = '("looking for" OR "need someone" OR "can anyone recommend" OR "who can build" OR "looking to hire" OR "recommendations for")';
const PROCUREMENT = '("request for proposal" OR "RFP" OR "invitation to bid" OR "expression of interest" OR "request for quotation" OR "tender")';
const PROBLEM = '("missed calls" OR "losing leads" OR "manual follow-ups" OR "can\'t keep up with enquiries" OR "double bookings" OR "too many messages")';
/** Cut the commonest noise: sellers and job ads. */
const NOT_SELLERS = '-"we build" -"hire me" -"our services"';

export function placeGroup(market: Region): string {
  if (market === 'international') return '';
  const names = activeCountries()
    .filter((c) => c.region === 'africa')
    .flatMap((c) => c.places.slice(0, 1));
  return `(${names.map((n) => (n.includes(' ') ? `"${n}"` : n)).join(' OR ')})`;
}

export interface IntentQuery {
  campaign: 'buyer' | 'procurement' | 'evaluation' | 'problem';
  platform: string;
  term: string;
}

export function intentQueries(service: PalService, market: Region, now = new Date()): IntentQuery[] {
  const after = `after:${new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10)}`;
  const place = placeGroup(market);
  const words = SERVICE_WORDS[service];
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const q: IntentQuery[] = [
    { campaign: 'buyer', platform: 'facebook', term: join('site:facebook.com', ASK, words, place, NOT_SELLERS, after) },
    { campaign: 'buyer', platform: 'linkedin', term: join('site:linkedin.com/posts', ASK, words, place, NOT_SELLERS, after) },
    { campaign: 'buyer', platform: 'reddit', term: join('site:reddit.com', ASK, words, '("my business" OR "our business" OR "small business" OR "our company")', place, NOT_SELLERS, after) },
    { campaign: 'procurement', platform: 'website', term: join(PROCUREMENT, words, place || '2026', after) },
    { campaign: 'evaluation', platform: 'any', term: join('(site:reddit.com OR site:linkedin.com/posts OR site:facebook.com)', '("alternative to" OR "switching from" OR "replacing" OR "unhappy with")', EVALUATION_WORDS[service], place, after) },
  ];
  if (service !== 'digital') {
    q.push({ campaign: 'problem', platform: 'any', term: join('(site:reddit.com OR site:facebook.com)', PROBLEM, '("my business" OR "our clinic" OR "our team" OR "my clients")', place, after) });
  }
  return q;
}

const PLATFORM_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)facebook\.com$/, 'facebook'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)reddit\.com$/, 'reddit'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(x|twitter)\.com$/, 'x'],
  [/(^|\.)youtube\.com$/, 'youtube'],
];

export function platformOf(url: string): string {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'website';
  }
  return PLATFORM_HOSTS.find(([re]) => re.test(host))?.[1] ?? 'website';
}

interface SearchPage {
  searchQuery?: { term?: string };
  organicResults?: Array<{ title?: string; url?: string; description?: string; date?: string }>;
}

export class IntentSearchConnector implements DiscoveryConnector {
  id = 'intent_search';
  reviewFirst = true;

  constructor(
    private token = process.env.APIFY_TOKEN?.trim() ?? '',
    private fetchImpl: typeof fetch = fetch,
    private guard?: Pick<BudgetGuard, 'charge'>
  ) {}

  status(): ConnectorStatus {
    return {
      id: this.id,
      name: 'Buying-intent search (Facebook, LinkedIn, Reddit, tenders)',
      tier: 1,
      active: Boolean(this.token),
      note: this.token
        ? 'Finds businesses asking to buy automation, AI or websites: requests, RFPs and tenders, people replacing tools, and owners describing the problem. Searches Google\'s index of public pages; you confirm each one.'
        : 'Add APIFY_TOKEN on the server to switch on.',
    };
  }

  async discover(query: DiscoveryQuery, signal?: AbortSignal): Promise<DiscoveredItem[]> {
    const service = (query.service ?? 'automation') as PalService;
    const market = (query.market ?? 'africa') as Region;
    const queries = intentQueries(service, market);
    const pages = await runApifyActor<SearchPage>({
      token: this.token,
      actor: APPROVED_ACTORS.googleSearch,
      input: {
        queries: queries.map((q) => q.term).join('\n'),
        resultsPerPage: Math.min(Math.max(query.maxResults ?? 10, 1), 10),
        maxPagesPerQuery: 1,
        countryCode: market === 'africa' ? 'za' : 'us',
        languageCode: 'en',
        mobileResults: false,
      },
      estimatedCostUsd: COST_PER_RUN_USD + COST_PER_QUERY_USD * queries.length,
      purpose: `intent search ${service} ${market}`,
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
        if (!r.url || !/^https?:\/\//.test(r.url) || seen.has(r.url)) continue;
        seen.add(r.url);
        const title = (r.title ?? '').trim();
        const published = r.date && !Number.isNaN(Date.parse(r.date)) ? new Date(r.date).toISOString() : undefined;
        items.push({
          business_name: title.slice(0, 160) || '(name not shown)',
          source_url: r.url,
          identity_links: [],
          excerpt: `${title}${r.description ? ` — ${r.description.trim()}` : ''}`.slice(0, 1000),
          published_date: published,
          platform: platformOf(r.url),
          query: term.slice(0, 300),
          service,
          campaign: q?.campaign ?? 'buyer',
        });
      }
    }
    return items;
  }
}
