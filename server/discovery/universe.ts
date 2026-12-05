/**
 * Business Universe (Audit & Plan v5.0, §5 "Find"): a list of real dental
 * clinics and home-services businesses per city, from Google Maps, and the
 * business-first hunt for signals on each of them:
 *
 *   - recent Google reviews that describe a problem PAL solves (supporting);
 *   - the business's own website: growth or change news, new systems, and
 *     how customers can book or ask (online booking, chat, WhatsApp, form).
 *
 * Nothing here is a lead. Signals go to the review list, where Jonathan
 * confirms them; businesses in the list are never contacted from here.
 */
import { createHash } from 'crypto';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import { APPROVED_ACTORS, runApifyActor } from './apify';
import { placeUrl } from './googleMaps';
import { saveCandidates, type PageFetcher } from './candidates';
import { CaptureError } from './capture';
import type { DiscoveredItem } from './connectors';
import type { BudgetGuard } from '../budgetGuard';
import { datesFromHtml } from '../verification/freshness';
import { newsLinks, pageText, reviewProblem, sentences, siteFacts, websiteSignal } from '../verification/signals';

/** Estimated Apify cost (pay per result): a place, a review, and the run itself. */
const COST_PER_PLACE_USD = 0.005;
const COST_PER_REVIEW_USD = 0.0006;
const COST_PER_RUN_USD = 0.01;
/** Reviews older than this are counted but not raised as signals. */
const REVIEW_MAX_AGE_DAYS = 60;
/** Website news older than this is not raised as a signal. */
const NEWS_MAX_AGE_DAYS = 90;
const DAY = 86_400_000;

export function prospectId(placeId: string): string {
  return `pro_${createHash('sha1').update(placeId).digest('hex').slice(0, 32)}`;
}

interface MapsReview {
  reviewId?: string;
  text?: string;
  publishedAtDate?: string;
  stars?: number;
}

interface MapsPlace {
  title?: string;
  placeId?: string;
  website?: string;
  phone?: string;
  address?: string;
  city?: string;
  categoryName?: string;
  totalScore?: number;
  reviewsCount?: number;
  permanentlyClosed?: boolean;
  temporarilyClosed?: boolean;
  reviews?: MapsReview[];
}

export interface UniverseInput {
  country: string;
  city: string;
  niche: string;
  /** Places to fetch (1–40). */
  max?: number;
  /** Newest reviews to read per place (0–20). */
  reviews?: number;
}

export interface UniverseResult {
  places: number;
  added: number;
  already_listed: number;
  reviews_read: number;
  review_signals: number;
  estimated_cost_usd: number;
}

const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(ltd|limited|llc|inc|pty|the)\b/g, '').trim();
const cleanUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u.slice(0, 2048) : undefined);

/** Build (or extend) the business list for one industry in one city. */
export async function buildUniverse(
  input: UniverseInput,
  deps: { token?: string; fetchImpl?: typeof fetch; guard?: Pick<BudgetGuard, 'charge'>; now?: Date; signal?: AbortSignal } = {}
): Promise<UniverseResult> {
  const country = getCountryProfile(input.country);
  const industry = getIndustryProfile(input.niche);
  if (!country || !industry || input.niche === 'general') throw new CaptureError('Pick a country and an industry (dental clinics or home services).');
  const city = input.city.trim();
  if (!city) throw new CaptureError('Pick a city.');
  const max = Math.min(Math.max(Math.round(input.max ?? 30), 1), 40);
  const reviews = Math.min(Math.max(Math.round(input.reviews ?? 10), 0), 20);
  const now = deps.now ?? new Date();
  const estimated = COST_PER_RUN_USD + max * (COST_PER_PLACE_USD + reviews * COST_PER_REVIEW_USD);

  const places = await runApifyActor<MapsPlace>({
    token: deps.token ?? process.env.APIFY_TOKEN?.trim() ?? '',
    actor: APPROVED_ACTORS.googleMaps,
    input: {
      searchStringsArray: [industry.search_terms[0]],
      locationQuery: `${city}, ${country.name}`,
      maxCrawledPlacesPerSearch: max,
      language: 'en',
      skipClosedPlaces: true,
      maxReviews: reviews,
      reviewsSort: 'newest',
      maxImages: 0,
      scrapeContacts: false,
    },
    estimatedCostUsd: estimated,
    purpose: `business list ${input.niche} ${city} ${country.code}`,
    fetchImpl: deps.fetchImpl ?? fetch,
    guard: deps.guard,
    signal: deps.signal,
  });

  const open = places.filter((p) => p.title?.trim() && p.placeId && !p.permanentlyClosed);
  // Several listings with the same name = a chain or several branches.
  const counts = new Map<string, number>();
  for (const p of open) counts.set(nameKey(p.title!), (counts.get(nameKey(p.title!)) ?? 0) + 1);

  let added = 0;
  let already = 0;
  let reviewsRead = 0;
  const signals: DiscoveredItem[] = [];
  for (const p of open) {
    const name = p.title!.trim().slice(0, 160);
    const maps = placeUrl(name, p.placeId!);
    const id = prospectId(p.placeId!);
    const website = cleanUrl(p.website);
    const recent = (p.reviews ?? []).filter((r) => r.text && r.publishedAtDate && !Number.isNaN(Date.parse(r.publishedAtDate)));
    reviewsRead += recent.length;
    try {
      await createRecord(
        'prospects',
        id,
        {
          status: 'new',
          name,
          country: country.code,
          city: (p.city || city).slice(0, 120),
          niche: industry.code,
          place_id: p.placeId!.slice(0, 200),
          maps_url: maps,
          ...(website ? { website } : {}),
          ...(p.phone ? { phone: p.phone.slice(0, 60) } : {}),
          ...(p.address ? { address: p.address.slice(0, 300) } : {}),
          ...(p.categoryName ? { category: p.categoryName.slice(0, 120) } : {}),
          ...(typeof p.totalScore === 'number' ? { rating: p.totalScore } : {}),
          ...(typeof p.reviewsCount === 'number' ? { reviews_count: Math.round(p.reviewsCount) } : {}),
          branches: Math.min(counts.get(nameKey(name)) ?? 1, 1000),
          website_status: website ? 'unscanned' : 'none',
          reviews_checked: recent.length,
          signal_count: 0,
          ...(reviews > 0 ? { last_reviews_at: now } : {}),
        },
        { now }
      );
      added++;
    } catch (err) {
      if ((err as { code?: number }).code === 6 || /already exists/i.test(String(err))) already++;
      else throw err;
    }

    // Recent reviews that describe a problem PAL solves.
    for (const r of recent) {
      const posted = new Date(r.publishedAtDate!);
      if (now.getTime() - posted.getTime() > REVIEW_MAX_AGE_DAYS * DAY) continue;
      const hit = reviewProblem(r.text!);
      if (!hit) continue;
      const review = r.text!.replace(/\s+/g, ' ').trim().slice(0, 800);
      signals.push({
        business_name: name,
        source_url: `${maps}&review=${encodeURIComponent(r.reviewId ?? createHash('sha1').update(review).digest('hex').slice(0, 16))}`,
        identity_links: website ? [website] : [],
        excerpt: `Google review of ${name} (${r.stars ?? '?'} stars, ${posted.toISOString().slice(0, 10)}): "${review}"`,
        platform: 'maps',
        published_date: posted.toISOString(),
        date_source: 'page',
        country: country.code,
        campaign: 'reviews',
        service: 'automation',
        prospect_id: id,
        identity_link: website ?? maps,
      });
    }
  }

  const saved = signals.length
    ? await saveCandidates(signals, { connector: 'business_scan', query: { niche: industry.code, country: country.code, city }, now })
    : { added: 0 };
  await countSignals(signals, now);
  return { places: open.length, added, already_listed: already, reviews_read: reviewsRead, review_signals: saved.added, estimated_cost_usd: Math.round(estimated * 100) / 100 };
}

/** Add new signals to each business's count. */
async function countSignals(items: DiscoveredItem[], now: Date) {
  const per = new Map<string, number>();
  for (const i of items) if (i.prospect_id) per.set(i.prospect_id, (per.get(i.prospect_id) ?? 0) + 1);
  for (const [id, n] of per) {
    const p = await getRecord('prospects', id);
    if (!p) continue;
    await updateRecord('prospects', id, { signal_count: Math.min(Number(p.signal_count ?? 0) + n, 1000), last_signal_at: now }, { actor: 'system:business-scan', now });
  }
}

export interface ScanResult {
  id: string;
  name: string;
  status: 'scanned' | 'none' | 'unreachable' | 'blocked';
  pages: number;
  signals: number;
  facts: ReturnType<typeof siteFacts> | null;
}

/**
 * Scan one business's website: its homepage and up to three news, about,
 * branch or careers pages on the same site (robots.txt obeyed). Growth and
 * system news become signals for review, dated by the page when it says.
 */
export async function scanProspect(id: string, fetchPage: PageFetcher, actor: string, now = new Date()): Promise<ScanResult> {
  const p = await getRecord('prospects', id);
  if (!p) throw new CaptureError('That business is not in the list.');
  const name = String(p.name);
  const website = p.website ? String(p.website) : '';
  if (!website) {
    await updateRecord('prospects', id, { website_status: 'none', last_scanned_at: now, status: 'scanned' }, { actor, now });
    return { id, name, status: 'none', pages: 0, signals: 0, facts: null };
  }

  let home: { ok: boolean; status: number; text: string };
  try {
    home = await fetchPage(website);
  } catch (err) {
    const status = /robots/i.test(String(err)) ? 'blocked' : 'unreachable';
    await updateRecord('prospects', id, { website_status: status, last_scanned_at: now, status: 'scanned' }, { actor, now });
    return { id, name, status, pages: 0, signals: 0, facts: null };
  }
  if (!home.ok) {
    await updateRecord('prospects', id, { website_status: 'unreachable', last_scanned_at: now, status: 'scanned' }, { actor, now });
    return { id, name, status: 'unreachable', pages: 0, signals: 0, facts: null };
  }

  const facts = siteFacts(home.text);
  const pages: Array<{ url: string; html: string }> = [{ url: website, html: home.text }];
  for (const link of newsLinks(home.text, website, 3)) {
    try {
      const r = await fetchPage(link);
      if (r.ok) pages.push({ url: link, html: r.text });
    } catch {
      /* robots or network: skip that page */
    }
  }

  const items: DiscoveredItem[] = [];
  for (const page of pages) {
    const dates = datesFromHtml(page.html, now);
    const dated = dates.published ?? dates.modified;
    if (dated && now.getTime() - dated.getTime() > NEWS_MAX_AGE_DAYS * DAY) continue;
    const hits = sentences(pageText(page.html))
      .map((s) => ({ s, hit: websiteSignal(s) }))
      .filter((x) => x.hit);
    if (!hits.length) continue;
    // One signal per page: growth before systems news, the first such sentence.
    const best = hits.find((x) => x.hit!.kind === 'growth') ?? hits[0];
    items.push({
      business_name: name,
      source_url: page.url,
      identity_links: [website],
      excerpt: `Website of ${name}: "${best.s.slice(0, 400)}"`,
      platform: 'website',
      ...(dated ? { published_date: dated.toISOString(), date_source: 'page' as const } : {}),
      country: String(p.country),
      campaign: 'website',
      service: 'automation',
      prospect_id: id,
      identity_link: website,
    });
  }

  const saved = items.length
    ? await saveCandidates(items, { connector: 'business_scan', query: { niche: String(p.niche), country: String(p.country), city: String(p.city ?? '') }, now })
    : { added: 0 };
  await updateRecord(
    'prospects',
    id,
    {
      status: 'scanned',
      website_status: 'scanned',
      online_booking: facts.online_booking,
      live_chat: facts.live_chat,
      whatsapp_link: facts.whatsapp_link,
      enquiry_form: facts.enquiry_form,
      booking_tools: facts.booking_tools.slice(0, 10),
      last_scanned_at: now,
    },
    { actor, now }
  );
  if (saved.added) await countSignals(items.slice(0, saved.added), now);
  return { id, name, status: 'scanned', pages: pages.length, signals: saved.added, facts };
}

/** Scan businesses whose website has not been scanned yet, a few at a time. */
export async function scanUnscanned(fetchPage: PageFetcher, actor: string, opts: { limit?: number; now?: Date } = {}) {
  const db = await getDb();
  const snap = await db.collection('prospects').where('website_status', '==', 'unscanned').limit(opts.limit ?? 25).get();
  const ids = snap.docs.map((d) => d.id);
  const results: ScanResult[] = [];
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const r = await scanProspect(id, fetchPage, actor, opts.now).catch(() => null);
      if (r) results.push(r);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return {
    scanned: results.length,
    with_signals: results.filter((r) => r.signals > 0).length,
    signals: results.reduce((n, r) => n + r.signals, 0),
    unreachable: results.filter((r) => r.status !== 'scanned').length,
  };
}

export interface Prospect {
  id: string;
  name: string;
  country: string;
  city: string;
  niche: string;
  maps_url: string;
  website: string | null;
  phone: string;
  rating: number | null;
  reviews_count: number | null;
  branches: number;
  website_status: string;
  online_booking: boolean | null;
  live_chat: boolean | null;
  whatsapp_link: boolean | null;
  enquiry_form: boolean | null;
  booking_tools: string[];
  signal_count: number;
  last_scanned_at: string | null;
  created: string;
}

const iso = (v: unknown): string | null =>
  v && typeof (v as { toDate?: () => Date }).toDate === 'function' ? (v as { toDate: () => Date }).toDate().toISOString() : v instanceof Date ? v.toISOString() : null;
const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);

/** The business list, businesses with signals first. */
export async function listProspects(limit = 500): Promise<{ prospects: Prospect[]; total: number; scanned: number; with_signals: number }> {
  const db = await getDb();
  const snap = await db.collection('prospects').limit(limit).get();
  const prospects = snap.docs
    .map((d): Prospect => {
      const x = d.data();
      return {
        id: d.id,
        name: String(x.name),
        country: String(x.country),
        city: String(x.city ?? ''),
        niche: String(x.niche),
        maps_url: String(x.maps_url),
        website: x.website ? String(x.website) : null,
        phone: String(x.phone ?? ''),
        rating: typeof x.rating === 'number' ? x.rating : null,
        reviews_count: typeof x.reviews_count === 'number' ? x.reviews_count : null,
        branches: Number(x.branches ?? 1),
        website_status: String(x.website_status ?? 'unscanned'),
        online_booking: bool(x.online_booking),
        live_chat: bool(x.live_chat),
        whatsapp_link: bool(x.whatsapp_link),
        enquiry_form: bool(x.enquiry_form),
        booking_tools: Array.isArray(x.booking_tools) ? (x.booking_tools as string[]) : [],
        signal_count: Number(x.signal_count ?? 0),
        last_scanned_at: iso(x.last_scanned_at),
        created: iso(x.created) ?? '',
      };
    })
    .sort((a, b) => b.signal_count - a.signal_count || b.branches - a.branches || (b.reviews_count ?? 0) - (a.reviews_count ?? 0));
  return {
    prospects,
    total: prospects.length,
    scanned: prospects.filter((p) => p.website_status !== 'unscanned').length,
    with_signals: prospects.filter((p) => p.signal_count > 0).length,
  };
}
