/**
 * Discovery connectors (v4.4 Phase 2). Every platform implements the same
 * interface, so Tier 1 and Tier 2 platforms can be switched on one by one
 * as access is approved, with no redesign.
 *
 * Priority order (v4.4): Tier 1 Instagram, Facebook, TikTok, LinkedIn;
 * Tier 2 Reddit, YouTube, X; maps last, only to confirm addresses or as a
 * fallback when social discovery falls short.
 */

export interface DiscoveryQuery {
  /** Industry code from config/industry_profiles.json. */
  niche: string;
  /** Country code from config/country_profiles.json. */
  country: string;
  /** Optional city to narrow the search. */
  city?: string;
  maxResults?: number;
  /** Buying-intent search: which PAL service line, and which market. */
  service?: 'automation' | 'intelligence' | 'digital';
  market?: 'africa' | 'international';
  /** Buyers (people asking for a provider) or opportunities (growth, improvement, system change in dental and home services). */
  hunt?: 'buyers' | 'opportunities';
}

/** One business found by a connector, before it is stored. */
export interface DiscoveredItem {
  business_name: string;
  /** Where the signal was seen. */
  source_url: string;
  /** The business's own profile or website links, used to identify it. */
  identity_links: string[];
  excerpt: string;
  published_date?: string;
  /** Platform of source_url, when the connector knows it. */
  platform?: string;
  /** The search that found it, for the review list. */
  query?: string;
  /** Country the post is about, when its text names a place; otherwise unknown. */
  country?: string | null;
  /** Buying-intent search: the PAL service line and the kind of search. */
  service?: string;
  campaign?: string;
  /** Where published_date came from, when the connector read it from the source itself. */
  date_source?: 'page' | 'url_id';
  /** Business-first signals: the business in PAL's list, and a link that identifies it. */
  prospect_id?: string;
  identity_link?: string;
}

export interface ConnectorStatus {
  id: string;
  name: string;
  tier: 1 | 2 | 3;
  active: boolean;
  /** Plain-English reason when not active, and what unlocks it. */
  note: string;
}

export interface DiscoveryConnector {
  id: string;
  status(): ConnectorStatus;
  discover(query: DiscoveryQuery, signal?: AbortSignal): Promise<DiscoveredItem[]>;
  /**
   * True when results must wait for Jonathan to confirm them before they
   * become evidence (v4.4: web search finds posts; Jonathan confirms each).
   */
  reviewFirst?: boolean;
}

/** Platforms not yet switched on, and what each one needs (v4.4 Step 2). */
const PENDING: ConnectorStatus[] = [
  { id: 'instagram', name: 'Instagram', tier: 1, active: false, note: 'Needs a PAL Instagram Business account and Meta App Review. Use "Add a lead from a link" meanwhile.' },
  { id: 'facebook', name: 'Facebook', tier: 1, active: false, note: 'Needs Meta App Review. Ad Library checks for US, African and Canadian ads stay manual. Use "Add a lead from a link" meanwhile.' },
  { id: 'tiktok', name: 'TikTok', tier: 1, active: false, note: 'TikTok\'s Research API is for academics only. Add public posts you see with "Add a lead from a link".' },
  { id: 'linkedin', name: 'LinkedIn', tier: 1, active: false, note: 'LinkedIn forbids scraping. Add posts you see with "Add a lead from a link"; Sales Navigator once approved.' },
  { id: 'reddit', name: 'Reddit', tier: 2, active: false, note: 'Commercial use needs Reddit\'s approval. Add threads you see with "Add a lead from a link".' },
  { id: 'x', name: 'X', tier: 2, active: false, note: 'Pay-per-use API. Switch on once revenue covers it, with a monthly cap.' },
];

export function founderCaptureStatus(): ConnectorStatus {
  return {
    id: 'founder_capture',
    name: 'Add a lead from a link',
    tier: 1,
    active: true,
    note: 'Paste any public post, profile or website you saw. Works for every platform and costs nothing.',
  };
}

export function connectorStatuses(active: DiscoveryConnector[]): ConnectorStatus[] {
  const live = active.map((c) => c.status());
  const liveIds = new Set(live.map((s) => s.id));
  return [founderCaptureStatus(), ...live, ...PENDING.filter((p) => !liveIds.has(p.id))].sort(
    (a, b) => a.tier - b.tier || Number(b.active) - Number(a.active)
  );
}
