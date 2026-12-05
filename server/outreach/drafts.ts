/**
 * Outreach drafts (Audit & Plan v5.0 §5 Approach). PAL never sends anything:
 * it rechecks the lead, writes a diagnosis and a draft, and Jonathan edits,
 * approves and sends it himself. Marking a draft as sent is refused until
 * PAL's own website is live (PAL_WEBSITE_URL), as the plan requires.
 */
import { randomUUID } from 'crypto';
import { getCountryProfile, isChannelAllowed } from '../../src/config/profiles';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { CaptureError } from '../discovery/capture';
import { verifyBusiness, type VerifyResult } from '../verification/verify';
import { competitionLevel } from '../verification/opportunity';
import { buildDraft, pickLead, recheck, type FounderCheck } from './approach';

type Audit = NonNullable<Parameters<typeof verifyBusiness>[1]>['audit'];

const toDate = (v: unknown): Date | null => {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

export const palWebsite = () => {
  const u = process.env.PAL_WEBSITE_URL?.trim();
  return u && /^https:\/\//.test(u) ? u : null;
};

async function suppressed(businessId: string, contact: string | null): Promise<boolean> {
  const db = await getDb();
  const byBiz = await db.collection('suppression_list').where('business_id', '==', businessId).limit(1).get();
  if (!byBiz.empty) return true;
  if (!contact) return false;
  const byContact = await db.collection('suppression_list').where('contact', '==', contact.toLowerCase()).limit(1).get();
  return !byContact.empty;
}

function pickChannel(country: string, r: VerifyResult, links: string[]) {
  if (r.routes.email && isChannelAllowed(country, 'email')) return { channel: 'email' as const, contact: r.routes.email };
  if (r.routes.whatsapp && isChannelAllowed(country, 'whatsapp_business', { publicWhatsAppShown: true })) return { channel: 'whatsapp_business' as const, contact: r.routes.whatsapp };
  for (const c of ['facebook', 'instagram', 'linkedin'] as const) {
    const link = links.find((l) => l.includes(`${c}.com`));
    if (r.socials[c] && link && isChannelAllowed(country, c)) return { channel: c, contact: link };
  }
  return null;
}

export interface PreparedDraft {
  id: string;
  channel: string;
  contact: string;
  subject: string;
  text: string;
  uncertain: boolean;
  competition_level: string;
}

/** Recheck an approved lead and write a draft for Jonathan to review. */
export async function prepareDraft(
  businessId: string,
  opts: { actor: string; now?: Date; audit?: Audit; standOutReason?: string }
): Promise<PreparedDraft> {
  const now = opts.now ?? new Date();
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');
  if (biz.status !== 'approved') throw new CaptureError('Approve the lead first. Drafts are written only for leads you approved.');
  if (await suppressed(businessId, null)) throw new CaptureError('This business asked not to be contacted.');

  // Recheck at approval time: the website, identity, signals and score, fresh.
  const r = await verifyBusiness(businessId, { actor: opts.actor, now, audit: opts.audit });
  const failed = Object.entries(r.score.gates).filter(([, g]) => !g.pass);
  if (failed.length) throw new CaptureError(`The recheck found a problem: ${failed.map(([, g]) => g.reason).join(' ')}`);

  const lead = pickLead(r.signals, now);
  if (!lead) throw new CaptureError('No dated, current signal to base a message on.');

  const db = await getDb();
  const checks = (await db.collection('discovery_candidates').where('business_id', '==', businessId).limit(20).get()).docs.map((d) => d.data());
  const c = checks.find((x) => x.url === lead.signal.source_url) ?? checks.find((x) => x.provider_chosen === true) ?? checks[0];
  const check: FounderCheck | null = c
    ? {
        open_status: (c.open_status as FounderCheck['open_status']) ?? null,
        provider_chosen: typeof c.provider_chosen === 'boolean' ? c.provider_chosen : null,
        competition_providers: typeof c.competition_providers === 'number' ? c.competition_providers : null,
        last_buyer_activity_at: toDate(c.last_buyer_activity_at),
        last_update_at: toDate(c.last_update_at),
        last_verified_at: toDate(c.last_verified_at),
      }
    : null;
  const rc = recheck(lead, check, now);
  if (rc.blockers.length) throw new CaptureError(`Not approaching: ${rc.blockers.join(' ')}`);

  const level = competitionLevel(check ? { providers: check.competition_providers, provider_chosen: check.provider_chosen === true, open_status: check.open_status } : null);
  const reason = (opts.standOutReason ?? '').trim();
  if (level === 'saturated' && reason.length < 10) {
    throw new CaptureError('Competition is saturated. Write down how PAL clearly stands out before drafting a message.');
  }

  const route = pickChannel(String(biz.country), r, (biz.canonical_social_links as string[]) ?? []);
  if (!route) throw new CaptureError('No public contact route this country allows.');
  if (await suppressed(businessId, route.contact)) throw new CaptureError('This contact asked not to be contacted.');

  const draft = buildDraft({
    now,
    name: String(biz.name),
    niche: String(biz.niche),
    lead,
    recheck: rc,
    areas: r.score.areas,
    website: r.website ? { online_booking: r.website.online_booking, live_chat: r.website.live_chat } : null,
    reviewComplaints: r.signals.filter((s) => s.platform === 'maps' && s.cls === 'C' && s.dateKnown && s.expiry.getTime() > now.getTime()).length,
    decisionMaker: r.decision_maker,
    channel: route.channel,
    competition: level,
    palWebsite: palWebsite(),
  });

  const id = `od_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await createRecord(
    'outreach_drafts',
    id,
    {
      status: 'pending',
      business_id: businessId,
      channel: route.channel,
      contact: route.contact.slice(0, 254),
      subject: draft.subject.slice(0, 200),
      text: draft.text.slice(0, 4000),
      approval_status: 'pending',
      diagnosis: draft.diagnosis,
      recheck: Object.fromEntries(Object.entries(rc.answers).map(([k, a]) => [k, `${a.answer}: ${a.note}`.slice(0, 300)])),
      uncertain: rc.uncertain,
      competition_level: level,
      ...(reason ? { stand_out_reason: reason.slice(0, 500) } : {}),
      score_total: r.score.total,
    },
    { now }
  );
  return { id, channel: route.channel, contact: route.contact, subject: draft.subject, text: draft.text, uncertain: rc.uncertain, competition_level: level };
}

export interface DraftView {
  id: string;
  business_id: string;
  business_name: string;
  country: string;
  channel: string;
  contact: string;
  subject: string;
  text: string;
  approval_status: string;
  status: string;
  diagnosis: Record<string, string>;
  recheck: Record<string, string>;
  uncertain: boolean;
  competition_level: string;
  stand_out_reason: string;
  score_total: number | null;
  outreach_rules: string[];
  created: string;
  sent_at: string | null;
}

export async function listDrafts(limit = 100): Promise<{ drafts: DraftView[]; website_live: boolean; pal_website: string | null }> {
  const db = await getDb();
  const snap = await db.collection('outreach_drafts').limit(limit).get();
  const names = new Map<string, { name: string; country: string }>();
  const drafts: DraftView[] = [];
  for (const d of snap.docs) {
    const x = d.data();
    const bid = String(x.business_id);
    if (!names.has(bid)) {
      const b = await getRecord('businesses', bid);
      names.set(bid, { name: String(b?.name ?? 'Unknown business'), country: String(b?.country ?? '') });
    }
    const b = names.get(bid)!;
    drafts.push({
      id: d.id,
      business_id: bid,
      business_name: b.name,
      country: b.country,
      channel: String(x.channel),
      contact: String(x.contact ?? ''),
      subject: String(x.subject ?? ''),
      text: String(x.text),
      approval_status: String(x.approval_status),
      status: String(x.status),
      diagnosis: (x.diagnosis as Record<string, string>) ?? {},
      recheck: (x.recheck as Record<string, string>) ?? {},
      uncertain: x.uncertain === true,
      competition_level: String(x.competition_level ?? 'unknown'),
      stand_out_reason: String(x.stand_out_reason ?? ''),
      score_total: typeof x.score_total === 'number' ? x.score_total : null,
      outreach_rules: getCountryProfile(b.country)?.privacy.outreach_rules ?? [],
      created: toDate(x.created)?.toISOString() ?? '',
      sent_at: toDate(x.sent_by_founder_at)?.toISOString() ?? null,
    });
  }
  const order: Record<string, number> = { pending: 0, approved: 1, sent: 2, rejected: 3 };
  drafts.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || b.created.localeCompare(a.created));
  return { drafts, website_live: Boolean(palWebsite()), pal_website: palWebsite() };
}

/** Jonathan edits and approves (or rejects) a draft. Approval never sends it. */
export async function decideDraft(id: string, decision: 'approved' | 'rejected', actor: string, edits: { text?: string; subject?: string } = {}, now = new Date()) {
  const d = await getRecord('outreach_drafts', id);
  if (!d) throw new CaptureError('That draft is not in PAL.');
  if (d.status === 'sent') throw new CaptureError('This message was already sent.');
  const text = edits.text?.trim();
  if (decision === 'approved' && text !== undefined && text.length < 20) throw new CaptureError('The message is too short.');
  if (decision === 'approved' && text && !/reply "?no"?|not hear from|unsubscribe|opt[- ]?out/i.test(text)) {
    throw new CaptureError('Keep the opt-out line in the message.');
  }
  await updateRecord(
    'outreach_drafts',
    id,
    {
      status: decision,
      approval_status: decision,
      approved_by: actor.slice(0, 128),
      decided_at: now,
      ...(text ? { text: text.slice(0, 4000) } : {}),
      ...(edits.subject?.trim() ? { subject: edits.subject.trim().slice(0, 200) } : {}),
    },
    { actor, now }
  );
  return { ok: true };
}

/** Jonathan sent it himself. Refused until PAL's website is live and the draft is approved. */
export async function markSent(id: string, actor: string, now = new Date()) {
  if (!palWebsite()) throw new CaptureError("PAL's website is not live yet. Outreach waits for it (Audit & Plan v5.0 §13).");
  const d = await getRecord('outreach_drafts', id);
  if (!d) throw new CaptureError('That draft is not in PAL.');
  if (d.approval_status !== 'approved') throw new CaptureError('Approve the draft before sending it.');
  if (await suppressed(String(d.business_id), String(d.contact ?? ''))) throw new CaptureError('This business asked not to be contacted.');
  await updateRecord('outreach_drafts', id, { status: 'sent', sent_by_founder_at: now }, { actor, now });
  return { ok: true };
}

/** An opt-out: never contact this business or address again; open drafts are withdrawn. */
export async function suppress(businessId: string, contact: string, reason: string, actor: string, now = new Date()) {
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');
  await createRecord(
    'suppression_list',
    `sup_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
    { status: 'active', business_id: businessId, contact: contact.trim().toLowerCase().slice(0, 254), reason: (reason.trim() || 'Asked not to be contacted').slice(0, 200), date: now },
    { now }
  );
  const db = await getDb();
  const open = await db.collection('outreach_drafts').where('business_id', '==', businessId).get();
  for (const d of open.docs) {
    if (d.get('status') === 'pending' || d.get('status') === 'approved') {
      await updateRecord('outreach_drafts', d.id, { status: 'rejected', approval_status: 'rejected', approved_by: actor.slice(0, 128), decided_at: now }, { actor, now });
    }
  }
  return { ok: true };
}
