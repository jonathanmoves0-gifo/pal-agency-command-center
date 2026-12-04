/**
 * Review list for posts found by web search (v4.4: "Jonathan confirms each
 * one before it becomes evidence"). Found posts wait here as pending; only a
 * confirmed post becomes a business and an evidence record.
 */
import { createHash } from 'crypto';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { CaptureError, captureBusiness, type CaptureResult } from './capture';
import type { DiscoveredItem, DiscoveryQuery } from './connectors';
import { classifyEvidence } from '../verification/classifier';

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
  country: string;
  niche: string;
  created: string;
  /** What problem the post shows, if any (same classifier as Phase 3). */
  signal: { category: string; matched: string } | null;
}

/** Store found posts as pending. A post already in the list (any decision) is skipped. */
export async function saveCandidates(
  items: DiscoveredItem[],
  ctx: { connector: string; query: DiscoveryQuery; now?: Date }
): Promise<{ added: number; already_seen: number }> {
  let added = 0;
  let already = 0;
  for (const item of items) {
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
          country: ctx.query.country,
          niche: ctx.query.niche,
          reviewer_decision: 'pending',
        },
        { now: ctx.now }
      );
      added++;
    } catch (err) {
      // gRPC code 6 = ALREADY_EXISTS: this post was found before.
      if ((err as { code?: number }).code === 6 || /already exists/i.test(String(err))) already++;
      else throw err;
    }
  }
  return { added, already_seen: already };
}

const toIso = (v: unknown): string =>
  v && typeof (v as { toDate?: () => Date }).toDate === 'function'
    ? (v as { toDate: () => Date }).toDate().toISOString()
    : v instanceof Date
      ? v.toISOString()
      : String(v ?? '');

export async function pendingCandidates(limit = 50): Promise<Candidate[]> {
  const db = await getDb();
  const snap = await db.collection('discovery_candidates').where('reviewer_decision', '==', 'pending').limit(200).get();
  return snap.docs
    .map((d) => {
      const x = d.data();
      return {
        id: d.id,
        connector: String(x.connector),
        platform: String(x.platform),
        url: String(x.url),
        title: String(x.title ?? ''),
        snippet: String(x.snippet ?? ''),
        query: String(x.query ?? ''),
        country: String(x.country),
        niche: String(x.niche),
        created: toIso(x.created),
        signal: (() => {
          const c = classifyEvidence(`${x.title ?? ''} ${x.snippet ?? ''}`);
          return c ? { category: c.category, matched: c.matched } : null;
        })(),
      };
    })
    // Posts that show a problem first, newest first within each group.
    .sort((a, b) => Number(Boolean(b.signal)) - Number(Boolean(a.signal)) || b.created.localeCompare(a.created))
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

/**
 * Confirm a post: it becomes a business (or joins the one already in PAL)
 * with an evidence record. A post link alone often does not identify the
 * business, so Jonathan can add its profile or website.
 */
export async function confirmCandidate(
  id: string,
  input: { business_name: string; extra_link?: string },
  actor: string,
  now?: Date
): Promise<CaptureResult> {
  const c = await getRecord('discovery_candidates', id);
  if (!c) throw new CaptureError('That post is no longer in the review list.');
  if (c.reviewer_decision !== 'pending') throw new CaptureError('That post was already reviewed.');
  const result = await captureBusiness(
    {
      link: String(c.url),
      business_name: input.business_name,
      extra_links: input.extra_link?.trim() ? [input.extra_link.trim()] : [],
      country: String(c.country),
      niche: String(c.niche),
      what_you_saw: String(c.snippet || c.title || 'Public post found by social search'),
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
