/**
 * Google Maps listings through Apify's approved Google Maps Actor.
 *
 * v4.4 puts maps LAST: "used only to confirm a business's address, or as a
 * fallback when social discovery falls short". It is Tier 3 here, listed
 * after every social platform, and only runs when Jonathan presses it.
 */
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import { APPROVED_ACTORS, runApifyActor } from './apify';
import type { BudgetGuard } from '../budgetGuard';
import type { ConnectorStatus, DiscoveredItem, DiscoveryConnector, DiscoveryQuery } from './connectors';

/** Estimated Apify cost: about $0.004 a place, plus the run itself. */
const COST_PER_PLACE_USD = 0.005;
const COST_PER_RUN_USD = 0.01;

interface Place {
  title?: string;
  placeId?: string;
  website?: string;
  phone?: string;
  address?: string;
  categoryName?: string;
  totalScore?: number;
  reviewsCount?: number;
  permanentlyClosed?: boolean;
  temporarilyClosed?: boolean;
}

export function placeUrl(name: string, placeId: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(placeId)}`;
}

export class GoogleMapsConnector implements DiscoveryConnector {
  id = 'google_maps';

  constructor(
    private token = process.env.APIFY_TOKEN?.trim() ?? '',
    private fetchImpl: typeof fetch = fetch,
    private guard?: Pick<BudgetGuard, 'charge'>
  ) {}

  status(): ConnectorStatus {
    return {
      id: this.id,
      name: 'Google Maps (fallback)',
      tier: 3,
      active: Boolean(this.token),
      note: this.token
        ? 'Last resort, per the plan: use only when social search finds too few businesses, or to confirm an address.'
        : 'Add APIFY_TOKEN on the server to switch on.',
    };
  }

  async discover(query: DiscoveryQuery, signal?: AbortSignal): Promise<DiscoveredItem[]> {
    const country = getCountryProfile(query.country);
    const industry = getIndustryProfile(query.niche);
    if (!country || !industry) throw new Error('Unknown country or niche.');
    const max = Math.min(Math.max(query.maxResults ?? 20, 1), 30);
    const city = query.city?.trim();

    const places = await runApifyActor<Place>({
      token: this.token,
      actor: APPROVED_ACTORS.googleMaps,
      input: {
        searchStringsArray: [industry.search_terms[0]],
        locationQuery: city ? `${city}, ${country.name}` : country.name,
        maxCrawledPlacesPerSearch: max,
        language: 'en',
        skipClosedPlaces: true,
        maxReviews: 0,
        maxImages: 0,
        scrapeContacts: false,
      },
      estimatedCostUsd: COST_PER_RUN_USD + COST_PER_PLACE_USD * max,
      purpose: `google maps ${query.niche} ${query.country}`,
      fetchImpl: this.fetchImpl,
      guard: this.guard,
      signal,
    });

    const items: DiscoveredItem[] = [];
    for (const p of places) {
      const name = (p.title ?? '').trim();
      if (!name || !p.placeId || p.permanentlyClosed) continue;
      const url = placeUrl(name, p.placeId);
      const facts = [
        p.categoryName,
        p.address && `Address: ${p.address}`,
        p.phone && `Phone: ${p.phone}`,
        p.totalScore !== undefined && `Rating ${p.totalScore} from ${p.reviewsCount ?? 0} reviews`,
        p.website ? `Website: ${p.website}` : 'No website listed',
      ].filter(Boolean);
      items.push({
        business_name: name.slice(0, 160),
        source_url: url,
        identity_links: p.website && /^https?:\/\//i.test(p.website) ? [p.website] : [],
        excerpt: `Google Maps listing. ${facts.join('. ')}.`.slice(0, 1000),
        platform: 'maps',
      });
    }
    return items;
  }
}
