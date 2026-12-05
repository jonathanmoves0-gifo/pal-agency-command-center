/**
 * Review list for posts found by web search (v4.4: "Jonathan confirms each
 * one before it becomes evidence"). Found posts wait here as pending; only a
 * confirmed post becomes a business and an evidence record.
 *
 * Each post carries its buying-intent class (A–F), the PAL service it is
 * about, the country it names, and its freshness (Audit & Plan v5.0 §6):
 * when it was posted, where that date came from, and the band it falls in.
 * An undated or expired post cannot be confirmed into the active queue.
 */
import { createHash } from 'crypto';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { CaptureError, captureBusiness, type CaptureResult } from './capture';
import type { DiscoveredItem, DiscoveryQuery } from './connectors';
import { classifyIntent, deadlineOf, type IntentClass } from '../verification/intent';
import {
  BAND_RANK,
  PROOF_SOURCES,
  closedWording,
  dateFromSnippet,
  dateFromUrl,
  datesFromHtml,
  freshness,
  kindOf,
  type DateSource,
  type Freshness,
} from '../verification/freshness';
import { detectCountry, getCountryProfile, type Region } from '../../src/config/profiles';

export function candidateId(url: string): string {
  return `cand_${createHash('sha1').update(url).digest('hex').slice(0, 32)}`;
}

export type OpenStatus = 'open' | 'closed' | 'uncertain';

export interface Candidate {
  id: string;
  connector: string;
  platform: string;
  url: string;
  title: string;
  snippet: string;
  query: string;
  /** Country the post names; empty when it names none (the founder picks one on confirm). */
  country: string;
  niche: string;
  service: string;
  campaign: string;
  published_date: string | null;
  date_source: DateSource | null;
  /** Date discovered. */
  created: string;
  last_verified_at: string | null;
  last_update_at: string | null;
  last_buyer_activity_at: string | null;
  last_competition_check_at: string | null;
  open_status: OpenStatus | null;
  competition_providers: number | null;
  provider_chosen: boolean | null;
  check_note: string;
  /** Business-first signals: the business in PAL's list and a link that identifies it. */
  prospect_id: string | null;
  identity_link: string | null;
  freshness: Freshness;
  intent: { cls: IntentClass; label: string; matched: string; reason: string; service: string | null; deadline: string | null; urgent: boolean };
}

const CLASS_ORDER: Record<IntentClass, number> = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };
/** Platforms PAL may open itself. Social posts need Jonathan to open them. */
const OPENABLE = new Set(['website', 'youtube']);

/** The best date PAL can find without opening the page, and where it came from. */
export function firstDate(item: { source_url: string; excerpt: string; published_date?: string }, now: Date): { date: Date; source: DateSource } | null {
  const fromId = dateFromUrl(item.source_url);
  if (fromId) return { date: fromId, source: 'url_id' };
  if (item.published_date && !Number.isNaN(Date.parse(item.published_date))) return { date: new Date(item.published_date), source: 'search' };
  const fromSnippet = dateFromSnippet(item.excerpt, now);
  if (fromSnippet) return { date: fromSnippet, source: 'snippet' };
  return null;
}

/** Store found posts as pending. A post already in the list (any decision) is skipped. */
export async function saveCandidates(
  items: DiscoveredItem[],
  ctx: { connector: string; query: DiscoveryQuery; now?: Date }
): Promise<{ added: number; already_seen: number; by_class: Record<IntentClass, number> }> {
  let added = 0;
  let already = 0;
  const by_class: Record<IntentClass, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
  const now = ctx.now ?? new Date();
  for (const item of items) {
    const intent = classifyIntent(item.excerpt, { url: item.source_url });
    const country =
      item.country ??
      detectCountry(item.excerpt, ctx.query.market as Region | undefined) ??
      (getCountryProfile(ctx.query.country ?? '') ? ctx.query.country : null);
    const dated =
      item.date_source && item.published_date && !Number.isNaN(Date.parse(item.published_date))
        ? { date: new Date(item.published_date), source: item.date_source as DateSource }
        : firstDate(item, now);
    try {
      await createRecord(
        'discovery_candidates',
        candidateId(item.source_url),
        {
          status: 'pending',
          connector: ctx.connector,
          platform: item.platform ?? 'website',
          url: item.source_url,
          title: item.business_name.slice(0, 300),
          snippet: item.excerpt.slice(0, 1000),
          query: (item.query ?? '').slice(0, 300),
          ...(country ? { country } : {}),
          niche: ctx.query.niche || 'general',
          ...(dated ? { published_date: dated.date, date_source: dated.source } : {}),
          ...(item.service ? { service: item.service } : {}),
          ...(item.campaign ? { campaign: item.campaign } : {}),
          ...(item.prospect_id ? { prospect_id: item.prospect_id } : {}),
          ...(item.identity_link ? { identity_link: item.identity_link } : {}),
          intent_class: intent.cls,
          reviewer_decision: 'pending',
        },
        { now: ctx.now }
      );
      added++;
      by_class[intent.cls]++;
    } catch (err) {
      // gRPC code 6 = ALREADY_EXISTS: this post was found before.
      if ((err as { code?: number }).code === 6 || /already exists/i.test(String(err))) already++;
      else throw err;
    }
  }
  return { added, already_seen: already, by_class };
}

const toIso = (v: unknown): string =>
  v && typeof (v as { toDate?: () => Date }).toDate === 'function'
    ? (v as { toDate: () => Date }).toDate().toISOString()
    : v instanceof Date
      ? v.toISOString()
      : String(v ?? '');
const isoOrNull = (v: unknown): string | null => (v ? toIso(v) : null);
const dateOrNull = (v: string | null): Date | null => (v ? new Date(v) : null);

function toCandidate(id: string, x: Record<string, unknown>, now = new Date()): Candidate {
  // Classified again on read, so improved rules apply to posts already waiting.
  const r = classifyIntent(`${x.snippet || x.title || ''}`, { url: String(x.url) });
  const published = isoOrNull(x.published_date);
  const lastUpdate = isoOrNull(x.last_update_at);
  const lastActivity = isoOrNull(x.last_buyer_activity_at);
  const dateSource = (x.date_source as DateSource | undefined) ?? (published ? 'search' : null);
  const fresh = freshness({
    kind: kindOf(r.cls, r.procurement),
    published: dateOrNull(published),
    dateSource,
    lastUpdate: dateOrNull(lastUpdate),
    lastBuyerActivity: dateOrNull(lastActivity),
    deadline: r.deadline ? new Date(r.deadline) : null,
    closed: x.open_status === 'closed',
    now,
  });
  return {
    id,
    connector: String(x.connector),
    platform: String(x.platform),
    url: String(x.url),
    title: String(x.title ?? ''),
    snippet: String(x.snippet ?? ''),
    query: String(x.query ?? ''),
    country: String(x.country ?? ''),
    niche: String(x.niche),
    service: String(x.service ?? r.service ?? ''),
    campaign: String(x.campaign ?? ''),
    published_date: published,
    date_source: dateSource,
    created: toIso(x.created),
    last_verified_at: isoOrNull(x.last_verified_at),
    last_update_at: lastUpdate,
    last_buyer_activity_at: lastActivity,
    last_competition_check_at: isoOrNull(x.last_competition_check_at),
    open_status: (x.open_status as OpenStatus | undefined) ?? null,
    competition_providers: typeof x.competition_providers === 'number' ? x.competition_providers : null,
    provider_chosen: typeof x.provider_chosen === 'boolean' ? x.provider_chosen : null,
    check_note: String(x.check_note ?? ''),
    prospect_id: x.prospect_id ? String(x.prospect_id) : null,
    identity_link: x.identity_link ? String(x.identity_link) : null,
    freshness: fresh,
    intent: { cls: r.cls, label: r.label, matched: r.matched, reason: r.reason, service: r.service, deadline: r.deadline, urgent: r.urgent },
  };
}

const RELEVANT: IntentClass[] = ['A', 'B', 'C', 'D'];

export async function pendingCandidates(limit = 50, now = new Date()): Promise<Candidate[]> {
  const db = await getDb();
  const snap = await db.collection('discovery_candidates').where('reviewer_decision', '==', 'pending').limit(500).get();
  return snap.docs
    .map((d) => toCandidate(d.id, d.data(), now))
    // Relevant posts first, then freshest, then strongest class, then newest.
    .sort(
      (a, b) =>
        Number(!RELEVANT.includes(a.intent.cls)) - Number(!RELEVANT.includes(b.intent.cls)) ||
        BAND_RANK[a.freshness.band] - BAND_RANK[b.freshness.band] ||
        CLASS_ORDER[a.intent.cls] - CLASS_ORDER[b.intent.cls] ||
        (b.published_date ?? b.created).localeCompare(a.published_date ?? a.created)
    )
    .slice(0, limit);
}

export async function rejectCandidate(id: string, actor: string, now?: Date): Promise<void> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  if (c.reviewer_decision !== 'pending') throw new CaptureError('That post was already reviewed.');
  await updateRecord(
    'discovery_candidates',
    id,
    { status: 'rejected', reviewer_decision: 'rejected', reviewed_by: actor.slice(0, 200) },
    { actor, now }
  );
}

/** Reject every waiting post in the given classes (e.g. all F). Marks them rejected; nothing is deleted. */
export async function rejectClasses(classes: IntentClass[], actor: string, now?: Date): Promise<number> {
  const waiting = await pendingCandidates(500, now);
  let n = 0;
  for (const c of waiting) {
    if (!classes.includes(c.intent.cls)) continue;
    await rejectCandidate(c.id, actor, now);
    n++;
  }
  return n;
}

/** Reject every waiting post past its freshness window (or found closed). Nothing is deleted. */
export async function rejectExpired(actor: string, now?: Date): Promise<number> {
  const waiting = await pendingCandidates(500, now);
  let n = 0;
  for (const c of waiting) {
    if (c.freshness.band !== 'expired') continue;
    await rejectCandidate(c.id, actor, now);
    n++;
  }
  return n;
}

/** Parse a YYYY-MM-DD date typed by Jonathan; refuses future dates. */
function typedDate(v: string | undefined, now: Date, what: string): Date | undefined {
  if (!v?.trim()) return undefined;
  const d = new Date(`${v.trim().slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new CaptureError(`The ${what} is not a valid date.`);
  if (d.getTime() > now.getTime() + 86_400_000) throw new CaptureError(`The ${what} is in the future.`);
  return d;
}

export interface CheckInput {
  /** The date the post was published, read on the post itself. */
  post_date?: string;
  /** The buyer's most recent reply or update, if newer. */
  last_activity_date?: string;
  open_status?: OpenStatus;
  competition_providers?: number;
  provider_chosen?: boolean;
  note?: string;
}

/**
 * Jonathan opened the post and records what he saw: its date, whether it is
 * still open, and the competition (§6 recheck, §10). This is proof, so the
 * date source becomes "founder" and the post counts as verified today.
 */
export async function recordCheck(id: string, input: CheckInput, actor: string, now = new Date()): Promise<Candidate> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  const postDate = typedDate(input.post_date, now, 'post date');
  const activity = typedDate(input.last_activity_date, now, 'latest activity date');
  const providers = input.competition_providers;
  if (providers !== undefined && (!Number.isInteger(providers) || providers < 0 || providers > 1000)) {
    throw new CaptureError('Providers replying must be a whole number.');
  }
  const competitionSeen = providers !== undefined || input.provider_chosen !== undefined;
  await updateRecord(
    'discovery_candidates',
    id,
    {
      ...(postDate ? { published_date: postDate, date_source: 'founder' } : {}),
      ...(activity ? { last_buyer_activity_at: activity } : {}),
      ...(input.open_status ? { open_status: input.open_status } : {}),
      ...(providers !== undefined ? { competition_providers: providers } : {}),
      ...(input.provider_chosen !== undefined ? { provider_chosen: input.provider_chosen } : {}),
      ...(competitionSeen ? { last_competition_check_at: now } : {}),
      ...(input.note?.trim() ? { check_note: input.note.trim().slice(0, 300) } : {}),
      // A provider chosen means the request is over.
      ...(input.provider_chosen ? { open_status: 'closed' } : {}),
      last_verified_at: now,
    },
    { actor, now }
  );
  const fresh = await getRecord('discovery_candidates', id);
  return toCandidate(id, fresh as Record<string, unknown>, now);
}

export type PageFetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

export interface RecheckResult {
  id: string;
  opened: boolean;
  date_found: boolean;
  closed: boolean;
  note: string;
}

/**
 * Recheck one post (§6 D): open its page where PAL is allowed to, read the
 * dates the page states about itself, and look for wording that the request
 * is over. Social posts PAL cannot open stay "uncertain" until Jonathan
 * checks them; PAL never marks them verified.
 */
export async function recheckCandidate(id: string, fetchPage: PageFetcher, actor: string, now = new Date()): Promise<RecheckResult> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  const url = String(c.url);
  const source = c.date_source as DateSource | undefined;
  const patch: Record<string, unknown> = {};
  // A date in the post's own ID needs no network.
  if (!source || !PROOF_SOURCES.includes(source)) {
    const fromId = dateFromUrl(url);
    if (fromId) Object.assign(patch, { published_date: fromId, date_source: 'url_id' });
  }
  if (!OPENABLE.has(String(c.platform))) {
    if (!c.open_status) patch.open_status = 'uncertain';
    if (Object.keys(patch).length) await updateRecord('discovery_candidates', id, patch, { actor, now });
    return { id, opened: false, date_found: Boolean(patch.published_date), closed: false, note: 'PAL cannot open this platform. Open the post and record what you see.' };
  }
  let page: { ok: boolean; status: number; text: string };
  try {
    page = await fetchPage(url);
  } catch (err) {
    if (Object.keys(patch).length) await updateRecord('discovery_candidates', id, patch, { actor, now });
    return { id, opened: false, date_found: Boolean(patch.published_date), closed: false, note: `Could not open the page: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200) };
  }
  if (!page.ok) {
    // Gone pages are a strong sign the opportunity is over, but not proof.
    patch.open_status = page.status === 404 || page.status === 410 ? 'closed' : 'uncertain';
    await updateRecord('discovery_candidates', id, { ...patch, last_verified_at: now }, { actor, now });
    return { id, opened: true, date_found: Boolean(patch.published_date), closed: patch.open_status === 'closed', note: `The page answered ${page.status}.` };
  }
  const dates = datesFromHtml(page.text, now);
  if (dates.published && source !== 'founder') Object.assign(patch, { published_date: dates.published, date_source: 'page' });
  if (dates.modified) patch.last_update_at = dates.modified;
  const text = page.text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 60_000);
  const closed = closedWording(text);
  const deadline = deadlineOf(text);
  if (closed || (deadline && Date.parse(deadline) < now.getTime())) patch.open_status = 'closed';
  else if (deadline) patch.open_status = 'open';
  else patch.open_status = 'uncertain';
  patch.last_verified_at = now;
  await updateRecord('discovery_candidates', id, patch, { actor, now });
  return {
    id,
    opened: true,
    date_found: Boolean(dates.published),
    closed: patch.open_status === 'closed',
    note: closed ? `Page says: "${closed}".` : deadline ? `Deadline on the page: ${deadline.slice(0, 10)}.` : 'Opened; no closing words found.',
  };
}

/**
 * Find dates for waiting posts that only have a search date or none:
 * decode post IDs (free), and open pages PAL may open (robots.txt obeyed),
 * a few at a time. Irrelevant (F) posts are skipped.
 */
export async function refreshDates(
  fetchPage: PageFetcher,
  actor: string,
  opts: { limit?: number; now?: Date } = {}
): Promise<{ checked: number; dated: number; closed: number; opened: number }> {
  const now = opts.now ?? new Date();
  const waiting = (await pendingCandidates(500, now)).filter(
    (c) => c.intent.cls !== 'F' && !(c.date_source && PROOF_SOURCES.includes(c.date_source)) && !c.last_verified_at
  );
  const todo = waiting.slice(0, opts.limit ?? 80);
  let dated = 0;
  let closed = 0;
  let opened = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const r = await recheckCandidate(c.id, fetchPage, actor, now).catch(() => null);
      if (!r) continue;
      if (r.date_found) dated++;
      if (r.closed) closed++;
      if (r.opened) opened++;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { checked: todo.length, dated, closed, opened };
}

/**
 * Confirm a post: it becomes a business (or joins the one already in PAL)
 * with an evidence record. A post link alone often does not identify the
 * business, so Jonathan can add its profile or website, and must say which
 * country the business is in when the post does not.
 *
 * Freshness gate: the post needs a proven date (from its page, its ID, or
 * Jonathan reading it on the post) and must not be expired or closed.
 */
export async function confirmCandidate(
  id: string,
  input: { business_name: string; extra_link?: string; country?: string; post_date?: string },
  actor: string,
  now = new Date()
): Promise<CaptureResult> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  if (c.reviewer_decision !== 'pending') throw new CaptureError('That post was already reviewed.');
  const country = (input.country || String(c.country ?? '')).trim().toUpperCase();
  if (!getCountryProfile(country)) throw new CaptureError('Pick the country this business is in.');

  const typed = typedDate(input.post_date, now, 'post date');
  const stored = c.date_source as DateSource | undefined;
  const provenStored = Boolean(c.published_date && stored && PROOF_SOURCES.includes(stored));
  if (!typed && !provenStored) {
    throw new CaptureError('Open the post and enter the date it was posted. PAL only has a search date for it, or none.');
  }
  const published = typed ?? new Date(toIso(c.published_date));
  const candidate = toCandidate(id, { ...c, published_date: published, date_source: typed ? 'founder' : stored }, now);
  if (candidate.freshness.band === 'expired') {
    throw new CaptureError(`${candidate.freshness.reason} Only confirm it if they posted again recently: record that date as their latest activity.`);
  }
  if (typed) {
    await updateRecord('discovery_candidates', id, { published_date: typed, date_source: 'founder', last_verified_at: now }, { actor, now });
  }

  const result = await captureBusiness(
    {
      link: String(c.url),
      business_name: input.business_name,
      extra_links: input.extra_link?.trim() ? [input.extra_link.trim()] : c.identity_link ? [String(c.identity_link)] : [],
      country,
      niche: String(c.niche || 'general'),
      what_you_saw: String(c.snippet || c.title || 'Public post found by search'),
      published_date: published.toISOString(),
    },
    { actor, source: String(c.connector), now }
  );
  await updateRecord(
    'discovery_candidates',
    id,
    { status: 'accepted', reviewer_decision: 'accepted', reviewed_by: actor.slice(0, 200), business_id: result.business_id },
    { actor, now }
  );
  return result;
}

/** Counts for the dashboard, straight from the database. */
export async function dashboardCounts(): Promise<{ leads_total: number; to_review: number; evidence_total: number }> {
  const db = await getDb();
  const [leads, review, evidence] = await Promise.all([
    db.collection('businesses').count().get(),
    db.collection('discovery_candidates').where('reviewer_decision', '==', 'pending').count().get(),
    db.collection('evidence_records').count().get(),
  ]);
  return {
    leads_total: leads.data().count,
    to_review: review.data().count,
    evidence_total: evidence.data().count,
  };
}

export interface SearchQuality {
  posts: number;
  by_class: Record<IntentClass, number>;
  /** Share of found posts that are active buyers or vendor evaluations (A+B). */
  buyer_rate: number;
  problem_aware_rate: number;
  /** Of the A/B posts you reviewed, the share you rejected as not real buyers. */
  false_positive_rate: number | null;
  reviewed_buyers: number;
  /** Of saved leads that were checked: identity confirmed, and a contact route found. */
  business_verification_rate: number | null;
  contact_verification_rate: number | null;
  checked_leads: number;
}

/**
 * Search accuracy, measured from the database (Buying Intent Engine §10):
 * class mix of everything found, how many claimed buyers the founder
 * rejected, and how many saved leads passed identity and contact checks.
 */
export async function searchQuality(): Promise<SearchQuality> {
  const db = await getDb();
  const [cands, scores] = await Promise.all([
    db.collection('discovery_candidates').limit(2000).get(),
    db.collection('lead_scores').limit(2000).get(),
  ]);
  const by_class: Record<IntentClass, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
  let reviewedBuyers = 0;
  let rejectedBuyers = 0;
  for (const d of cands.docs) {
    const c = toCandidate(d.id, d.data());
    by_class[c.intent.cls]++;
    const decision = d.get('reviewer_decision');
    if ((c.intent.cls === 'A' || c.intent.cls === 'B') && decision !== 'pending') {
      reviewedBuyers++;
      if (decision === 'rejected') rejectedBuyers++;
    }
  }
  // Latest score per business.
  const latest = new Map<string, Record<string, unknown>>();
  for (const d of scores.docs) {
    const s = d.data();
    const prev = latest.get(String(s.business_id));
    const t = (v: unknown) => Date.parse(toIso(v)) || 0;
    if (!prev || t(s.created) > t(prev.created)) latest.set(String(s.business_id), s);
  }
  const checked = [...latest.values()];
  const passes = (s: Record<string, unknown>, k: string) => String((s.gate_results as Record<string, string>)?.[k] ?? '').startsWith('pass');
  const posts = cands.size;
  const rate = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : null);
  return {
    posts,
    by_class,
    buyer_rate: rate(by_class.A + by_class.B, posts) ?? 0,
    problem_aware_rate: rate(by_class.C, posts) ?? 0,
    false_positive_rate: rate(rejectedBuyers, reviewedBuyers),
    reviewed_buyers: reviewedBuyers,
    business_verification_rate: rate(checked.filter((s) => passes(s, 'identity')).length, checked.length),
    contact_verification_rate: rate(checked.filter((s) => passes(s, 'contact_route')).length, checked.length),
    checked_leads: checked.length,
  };
}
