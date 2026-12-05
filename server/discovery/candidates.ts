/**
 * Review list for posts found by web search (v4.4: "Jonathan confirms each
 * one before it becomes evidence"). Found posts wait here as pending; only a
 * confirmed post becomes a business and an evidence record.
 *
 * Each post carries its buying-intent class (A–F), the PAL service it is
 * about, its publication date and the country it names, so the founder sees
 * the strongest buyers first and search accuracy can be measured.
 */
import { createHash } from 'crypto';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { CaptureError, captureBusiness, type CaptureResult } from './capture';
import type { DiscoveredItem, DiscoveryQuery } from './connectors';
import { classifyIntent, type IntentClass } from '../verification/intent';
import { detectCountry, getCountryProfile, type Region } from '../../src/config/profiles';

export function candidateId(url: string): string {
  return `cand_${createHash('sha1').update(url).digest('hex').slice(0, 32)}`;
}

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
  created: string;
  intent: { cls: IntentClass; label: string; matched: string; reason: string; service: string | null; deadline: string | null; urgent: boolean };
}

const CLASS_ORDER: Record<IntentClass, number> = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };

/** Store found posts as pending. A post already in the list (any decision) is skipped. */
export async function saveCandidates(
  items: DiscoveredItem[],
  ctx: { connector: string; query: DiscoveryQuery; now?: Date }
): Promise<{ added: number; already_seen: number; by_class: Record<IntentClass, number> }> {
  let added = 0;
  let already = 0;
  const by_class: Record<IntentClass, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
  for (const item of items) {
    const intent = classifyIntent(item.excerpt, { url: item.source_url });
    const country =
      item.country ??
      detectCountry(item.excerpt, ctx.query.market as Region | undefined) ??
      (getCountryProfile(ctx.query.country ?? '') ? ctx.query.country : null);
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
          ...(item.published_date ? { published_date: new Date(item.published_date) } : {}),
          ...(item.service ? { service: item.service } : {}),
          ...(item.campaign ? { campaign: item.campaign } : {}),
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

function toCandidate(id: string, x: Record<string, unknown>): Candidate {
  // Classified again on read, so improved rules apply to posts already waiting.
  const r = classifyIntent(`${x.snippet || x.title || ''}`, { url: String(x.url) });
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
    published_date: x.published_date ? toIso(x.published_date) : null,
    created: toIso(x.created),
    intent: { cls: r.cls, label: r.label, matched: r.matched, reason: r.reason, service: r.service, deadline: r.deadline, urgent: r.urgent },
  };
}

export async function pendingCandidates(limit = 50): Promise<Candidate[]> {
  const db = await getDb();
  const snap = await db.collection('discovery_candidates').where('reviewer_decision', '==', 'pending').limit(300).get();
  return snap.docs
    .map((d) => toCandidate(d.id, d.data()))
    // Strongest buyers first; newest first within a class.
    .sort(
      (a, b) =>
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
  const waiting = await pendingCandidates(300);
  let n = 0;
  for (const c of waiting) {
    if (!classes.includes(c.intent.cls)) continue;
    await rejectCandidate(c.id, actor, now);
    n++;
  }
  return n;
}

/**
 * Confirm a post: it becomes a business (or joins the one already in PAL)
 * with an evidence record. A post link alone often does not identify the
 * business, so Jonathan can add its profile or website, and must say which
 * country the business is in when the post does not.
 */
export async function confirmCandidate(
  id: string,
  input: { business_name: string; extra_link?: string; country?: string },
  actor: string,
  now?: Date
): Promise<CaptureResult> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  if (c.reviewer_decision !== 'pending') throw new CaptureError('That post was already reviewed.');
  const country = (input.country || String(c.country ?? '')).trim().toUpperCase();
  if (!getCountryProfile(country)) throw new CaptureError('Pick the country this business is in.');
  const published = c.published_date ? toIso(c.published_date) : undefined;
  const result = await captureBusiness(
    {
      link: String(c.url),
      business_name: input.business_name,
      extra_links: input.extra_link?.trim() ? [input.extra_link.trim()] : [],
      country,
      niche: String(c.niche || 'general'),
      what_you_saw: String(c.snippet || c.title || 'Public post found by search'),
      ...(published ? { published_date: published } : {}),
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
