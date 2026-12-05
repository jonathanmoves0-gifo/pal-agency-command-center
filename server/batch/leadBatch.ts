/**
 * The lead batch: the best leads PAL has, split by region (config/lead_batch.json,
 * 20 African + 30 international = 50). Only leads that passed every check
 * count; the rest are listed with the reason they are left out, so the
 * founder can see what to fix. Everything comes from the database.
 */
import { LEAD_BATCH, REGIONS, regionOf, type Region } from '../../src/config/profiles';
import { getDb } from '../firestore/db';
import { latestScore } from '../verification/verify';
import { freshness, type FreshBand, type SignalKind } from '../verification/freshness';

export interface BatchLead {
  id: string;
  name: string;
  country: string;
  region: Region;
  niche: string;
  status: string;
  score: number | null;
  band: string | null;
  /** Failed checks, in plain words. Empty when every check passed. */
  failed_checks: string[];
  problem: { category: string; excerpt: string; source_url: string; platform: string; seen: string | null; expires: string | null; band: FreshBand; band_reason: string } | null;
  /** One line on why the lead scored as it did. */
  why: string;
  contact: string;
  scored_at: string | null;
}

export interface RegionBatch {
  target: number;
  picked: BatchLead[];
  /** Passed every check but did not make the top of the list. */
  reserve: BatchLead[];
}

export interface LeadBatchResult {
  target: number;
  regions: Record<Region, RegionBatch>;
  /** Saved leads left out of the batch, with the reason. */
  not_ready: BatchLead[];
  funnel: { posts_found: number; posts_waiting: number; posts_rejected: number; leads_saved: number; passed_checks: number; in_batch: number; approved: number };
}

const CHECK_NAMES: Record<string, string> = {
  identity: 'could not prove the business is real',
  evidence: 'no current buying signal (hiring or news alone does not count)',
  contact_route: 'no allowed way to contact them',
};

/** A lead counts towards the batch only when it is scored, passed every check, and was not rejected. */
export function isReady(l: BatchLead): boolean {
  return l.score !== null && l.failed_checks.length === 0 && l.band !== 'Rejected' && l.status !== 'rejected';
}

/** Best first: score, then the freshest problem. */
export function rank(a: BatchLead, b: BatchLead): number {
  const s = (b.score ?? -1) - (a.score ?? -1);
  if (s !== 0) return s;
  return (Date.parse(b.problem?.seen ?? '') || 0) - (Date.parse(a.problem?.seen ?? '') || 0);
}

/** Pure selection, kept apart from the database so it can be tested. */
export function selectBatch(leads: BatchLead[], target = LEAD_BATCH): Pick<LeadBatchResult, 'target' | 'regions' | 'not_ready'> {
  const regions = {} as Record<Region, RegionBatch>;
  for (const r of REGIONS) {
    const ready = leads.filter((l) => l.region === r && isReady(l)).sort(rank);
    regions[r] = { target: target.regions[r], picked: ready.slice(0, target.regions[r]), reserve: ready.slice(target.regions[r]) };
  }
  return { target: target.total, regions, not_ready: leads.filter((l) => !isReady(l)).sort(rank) };
}

const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = typeof (v as { toDate?: () => Date }).toDate === 'function' ? (v as { toDate: () => Date }).toDate() : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Strips the "12/30: " prefix the scorer puts on each reason. */
const reason = (s: string | undefined) => (s ?? '').replace(/^\d+\/\d+:\s*/, '');

async function loadLeads(limit = 500): Promise<BatchLead[]> {
  const db = await getDb();
  const snap = await db.collection('businesses').limit(limit).get();
  return Promise.all(
    snap.docs.map(async (d) => {
      const [score, signals] = await Promise.all([latestScore(d.id), db.collection('signals').where('business_id', '==', d.id).limit(20).get()]);
      // The newest signal and the post it came from.
      const sig = signals.docs
        .map((s) => ({ id: s.id, ...s.data() }) as Record<string, unknown> & { id: string })
        .sort((a, b) => (Date.parse(iso(b.created) ?? '') || 0) - (Date.parse(iso(a.created) ?? '') || 0))[0];
      let problem: BatchLead['problem'] = null;
      if (sig) {
        const evId = (sig.evidence_ids as string[] | undefined)?.[0];
        const ev = evId ? await db.collection('evidence_records').doc(evId).get() : null;
        const seen = iso(ev?.get('published_date'));
        const kind: SignalKind = sig.category === 'problem_aware' || sig.category === 'complaint' ? 'problem' : sig.category === 'business_trigger' ? 'growth' : 'buyer';
        const expiresAt = iso(sig.expiry_date);
        // Leads are confirmed with a proven date (page, post ID or Jonathan), so a stored date counts as proven.
        const fresh = freshness({ kind, published: seen ? new Date(seen) : null, dateSource: seen ? 'founder' : null, now: new Date() });
        const deadlinePassed = expiresAt !== null && Date.parse(expiresAt) < Date.now();
        problem = {
          band: deadlinePassed ? 'expired' : fresh.band,
          band_reason: deadlinePassed ? 'Its window or deadline has passed.' : fresh.reason,
          category: String(sig.category),
          excerpt: String(ev?.get('excerpt') ?? ''),
          source_url: String(ev?.get('source_url') ?? ''),
          platform: String(ev?.get('platform') ?? ''),
          seen: seen ?? iso(ev?.get('observed_date')),
          expires: iso(sig.expiry_date),
        };
      }
      const failed = score ? Object.entries(score.gate_results).filter(([, v]) => v.startsWith('fail')).map(([k]) => CHECK_NAMES[k] ?? k.replace(/_/g, ' ')) : [];
      if (score && score.band === 'Rejected' && failed.length === 0) failed.push('scored under 50 points');
      // Freshness is a gate: a score made while the signal was current does not keep it current.
      if (score && problem?.band === 'expired' && !failed.includes('buying signal expired')) failed.push('buying signal expired');
      const country = String(d.get('country'));
      return {
        id: d.id,
        name: String(d.get('name')),
        country,
        region: regionOf(country),
        niche: String(d.get('niche')),
        status: String(d.get('status') ?? ''),
        score: score ? score.total : null,
        band: score ? score.band : null,
        failed_checks: score ? failed : ['not checked yet'],
        problem,
        why: score ? reason(score.explanations.motivation ?? score.explanations.intent ?? score.explanations.pain) : 'Not checked yet.',
        contact: score ? reason(score.explanations.access ?? score.explanations.contact) : '',
        scored_at: score?.created || null,
      };
    })
  );
}

export async function leadBatch(): Promise<LeadBatchResult> {
  const db = await getDb();
  const [leads, found, waiting, rejected] = await Promise.all([
    loadLeads(),
    db.collection('discovery_candidates').count().get(),
    db.collection('discovery_candidates').where('reviewer_decision', '==', 'pending').count().get(),
    db.collection('discovery_candidates').where('reviewer_decision', '==', 'rejected').count().get(),
  ]);
  const sel = selectBatch(leads);
  const inBatch = REGIONS.reduce((n, r) => n + sel.regions[r].picked.length, 0);
  return {
    ...sel,
    funnel: {
      posts_found: found.data().count,
      posts_waiting: waiting.data().count,
      posts_rejected: rejected.data().count,
      leads_saved: leads.length,
      passed_checks: leads.filter(isReady).length,
      in_batch: inBatch,
      approved: leads.filter((l) => l.status === 'approved').length,
    },
  };
}
