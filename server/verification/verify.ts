/**
 * Phase 3 verification run for one business (v4.4):
 *   1. Website check (honest crawler): booking tools, chat, public contact
 *      routes, a named owner/manager, and the social links the business
 *      publishes itself.
 *   2. Identity resolution: website ↔ social profile links.
 *   3. Buying-intent classifier (A–F) → signals with expiry or RFP deadline.
 *   4. Gates + 100-point buying-intent score with a reason for every point,
 *      plus a separate evidence-confidence score → lead_scores.
 * Approval is refused while any gate fails.
 */
import { createHash, randomUUID } from 'crypto';
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import { parseLink } from '../../src/discovery/links';
import { auditBusinessWebsite, type AuditedBusinessData } from '../webCrawler';
import { createRecord, getDb, getRecord, updateRecord } from '../firestore/db';
import { CaptureError } from '../discovery/capture';
import { classifyIntent, intentExpiry, ownerVoice, wantsToImprove, type IntentClass } from './intent';
import type { ScoreInput, ScoreSignal } from './score';
import { OPPORTUNITY_MODEL, scoreOpportunity, type OpportunityInput, type OpportunityResult } from './opportunity';
import { prospectId } from '../discovery/universe';

/** How each intent class is stored as a signal. F is not stored. */
const SIGNAL_CATEGORY: Record<Exclude<IntentClass, 'F'>, string> = {
  A: 'active_buyer',
  B: 'vendor_evaluation',
  C: 'problem_aware',
  D: 'business_trigger',
  E: 'weak',
};

type Audit = (opts: { domain: string; businessName?: string; regionHint?: string }) => Promise<AuditedBusinessData>;

const toDate = (v: unknown): Date | null => {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

const shortId = (prefix: string, ...parts: string[]) =>
  `${prefix}_${createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 24)}`;

export interface VerifyResult {
  business_id: string;
  identity_status: ScoreInput['identity']['status'];
  score: OpportunityResult;
  score_id: string;
  website_checked: boolean;
  /** Public business routes PAL can use, with where they were found. */
  routes: { email: string | null; whatsapp: string | null; phone: string | null; source: string | null };
  decision_maker: { name: string; role: string; source: string } | null;
  /** The signals behind the score (for the diagnosis and the recheck). */
  signals: ScoreSignal[];
  socials: { instagram: boolean; facebook: boolean; linkedin: boolean };
  website: OpportunityInput['website'];
}

export async function verifyBusiness(
  businessId: string,
  opts: { actor: string; now?: Date; audit?: Audit } = { actor: 'system' }
): Promise<VerifyResult> {
  const now = opts.now ?? new Date();
  const db = await getDb();
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');

  const country = getCountryProfile(String(biz.country));
  const industry = getIndustryProfile(String(biz.niche));
  const domain = String(biz.normalised_domain ?? '');
  let keys: string[] = (biz.identity_keys as string[]) ?? [];
  let links: string[] = (biz.canonical_social_links as string[]) ?? [];

  // 1. Website check.
  let site: AuditedBusinessData | null = null;
  if (domain) {
    const audit = opts.audit ?? ((o) => auditBusinessWebsite(o));
    try {
      site = await audit({ domain, businessName: String(biz.name), regionHint: [biz.city, country?.name].filter(Boolean).join(' ') });
    } catch {
      site = null;
    }
  }
  const reachable = Boolean(site?.audit.reachable);

  // 2. Identity: social profiles the business links to from its own website.
  let identity: ScoreInput['identity'];
  const siteKeys = new Map<string, string>();
  for (const url of site?.socialLinks ?? []) {
    try {
      const p = parseLink(url);
      for (const k of p.identityKeys) if (!k.startsWith('domain:')) siteKeys.set(k, p.profileUrl ?? url);
    } catch {
      /* not a usable link */
    }
  }
  const confirmed = [...siteKeys.keys()].filter((k) => keys.includes(k));
  if (reachable && confirmed.length) {
    identity = { status: 'verified', reason: `Their website ${domain} links to the same ${confirmed.map((k) => k.replace(':', ' @')).join(', ')} PAL found.` };
  } else if (reachable) {
    identity = { status: 'probable', reason: `Their website ${domain} is live, but it does not link to the social profile PAL found, so the two are not proven to match.` };
  } else if (keys.some((k) => k.startsWith('maps:'))) {
    identity = { status: 'probable', reason: 'Listed on Google Maps as a business at a real address.' };
  } else if (new Set(keys.map((k) => k.split(':')[0])).size >= 2) {
    identity = { status: 'probable', reason: `You linked ${keys.length} accounts to this business by hand; no website confirms them yet.` };
  } else {
    identity = {
      status: 'unverified',
      reason: domain
        ? `Website ${domain} could not be checked${site?.audit.error_note ? ` (${site.audit.error_note})` : ''}, and only one link is known.`
        : 'Only one link is known. Add their website or another profile to confirm who they are.',
    };
  }

  // Officially linked accounts (website → profile) become identity keys, unless
  // another business in PAL already owns them (then a human decides).
  const newKeys: string[] = [];
  for (const [k, url] of siteKeys) {
    if (keys.includes(k)) continue;
    const clash = await db.collection('businesses').where('identity_keys', 'array-contains', k).limit(1).get();
    if (!clash.empty) continue;
    newKeys.push(k);
    if (!links.includes(url)) links = [...links, url];
    const platform = k.split(':')[0];
    try {
      await createRecord(
        'social_profiles',
        `${platform}_${k.split(':')[1]}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 128),
        { status: 'active', business_id: businessId, platform, url, how_linked: 'website_link' },
        { now }
      );
    } catch {
      /* already stored */
    }
  }
  keys = [...keys, ...newKeys].slice(0, 20);

  // Decision-maker named on their own website (never guessed).
  const dm = site?.decisionMakers.find((d) => d.name && /^https?:\/\//.test(d.source)) ?? null;
  if (dm) {
    try {
      await createRecord(
        'contacts',
        shortId('ct', businessId, dm.name.toLowerCase()),
        { status: 'found', business_id: businessId, name: dm.name.slice(0, 120), role: (dm.role || '').slice(0, 120), source_url: dm.source, verified_date: now, channel_types: [] },
        { now }
      );
    } catch {
      /* already stored */
    }
  }
  const storedContacts = await db.collection('contacts').where('business_id', '==', businessId).limit(5).get();
  const contactDoc = storedContacts.docs.map((d) => d.data()).find((c) => c.name);
  const decisionMaker = contactDoc ? { name: String(contactDoc.name), role: String(contactDoc.role ?? ''), source: String(contactDoc.source_url) } : null;

  // 3. Evidence → signals.
  const evSnap = await db.collection('evidence_records').where('business_id', '==', businessId).limit(50).get();
  const signals: ScoreSignal[] = [];
  let founderConfirmed = false;
  for (const doc of evSnap.docs) {
    const ev = doc.data();
    const excerpt = String(ev.excerpt ?? '');
    // Third-party company data (Apollo) and the business's own website are not buying signals.
    if (ev.platform === 'apollo' || ev.kind === 'indication') continue;
    const r = classifyIntent(excerpt, { url: String(ev.source_url) });
    if (r.cls === 'F') continue;
    if (ev.kind === 'observed') founderConfirmed = true;
    const published = toDate(ev.published_date);
    const date = published ?? toDate(ev.observed_date) ?? now;
    const expiry = intentExpiry(r, date);
    try {
      await createRecord(
        'signals',
        `sig_${doc.id}`.slice(0, 128),
        {
          status: 'active',
          business_id: businessId,
          evidence_ids: [doc.id],
          category: SIGNAL_CATEGORY[r.cls],
          ...(r.service ? { service: r.service } : {}),
          confidence: r.cls === 'A' ? 0.9 : r.cls === 'B' ? 0.8 : 0.6,
          expiry_date: expiry,
          reviewer_decision: 'pending',
        },
        { now }
      );
    } catch {
      /* classified before */
    }
    signals.push({
      cls: r.cls,
      service: r.service,
      date,
      dateKnown: Boolean(published),
      expiry,
      deadline: r.deadline ? new Date(r.deadline) : null,
      excerpt,
      source_url: String(ev.source_url),
      platform: String(ev.platform),
      specificity: r.specificity,
      specifics: r.specifics,
      urgent: r.urgent,
      procurement: r.procurement,
      ownerVoice: ownerVoice(excerpt),
      motivation: wantsToImprove(excerpt),
    });
  }

  // 4. Qualify: the Maps listing, the website, and what Jonathan recorded about competition.
  const mapsKey = keys.find((k) => k.startsWith('maps:'));
  const pros = mapsKey ? await getRecord('prospects', prospectId(mapsKey.slice(5))) : null;
  const place: OpportunityInput['place'] = pros
    ? { branches: Number(pros.branches ?? 1), reviews_count: typeof pros.reviews_count === 'number' ? pros.reviews_count : null, rating: typeof pros.rating === 'number' ? pros.rating : null, maps_url: String(pros.maps_url) }
    : null;
  const website: OpportunityInput['website'] = reachable && site
    ? { reachable: true, online_booking: site.audit.has_booking_tool, live_chat: site.audit.has_live_chat, booking_tools: site.audit.booking_tools_found, url: `https://${domain}/` }
    : pros?.website_status === 'scanned'
      ? { reachable: true, online_booking: Boolean(pros.online_booking), live_chat: Boolean(pros.live_chat), booking_tools: (pros.booking_tools as string[]) ?? [], url: String(pros.website) }
      : null;
  const checks = (await db.collection('discovery_candidates').where('business_id', '==', businessId).limit(20).get()).docs.map((d) => d.data());
  const checked = checks.find((c) => c.provider_chosen === true) ?? checks.find((c) => typeof c.competition_providers === 'number' || c.open_status);
  const competition: OpportunityInput['competition'] = checked
    ? {
        providers: typeof checked.competition_providers === 'number' ? checked.competition_providers : null,
        provider_chosen: checked.provider_chosen === true,
        open_status: (checked.open_status as 'open' | 'closed' | 'uncertain' | undefined) ?? null,
      }
    : null;

  const score = scoreOpportunity({
    focusIndustry: ['dental', 'home_services'].includes(String(biz.niche)),
    place,
    website,
    competition,
    now,
    country: String(biz.country),
    countryActive: Boolean(country?.active),
    identity,
    signals,
    founderConfirmed,
    decisionMaker,
    routes: {
      emails: site?.emails ?? [],
      whatsappShown: Boolean(site?.hasDirectWhatsAppLink),
      instagram: keys.some((k) => k.startsWith('instagram:')),
      facebook: keys.some((k) => k.startsWith('facebook:')),
      linkedin: keys.some((k) => k.startsWith('linkedin:')),
    },
  });

  // Public routes: the website first, then the Maps listing. WhatsApp only if the business shows it.
  const routes: VerifyResult['routes'] = {
    email: site?.emails[0] ?? (typeof biz.public_email === 'string' && biz.public_email ? biz.public_email : null),
    whatsapp: site?.hasDirectWhatsAppLink ? (site.whatsappNumbers[0] ?? null) : null,
    phone: site?.phones[0] ?? (pros?.phone ? String(pros.phone) : null),
    source: site?.emails.length || site?.phones.length ? `https://${domain}/` : pros?.phone ? String(pros.maps_url) : null,
  };

  const scoreId = `score_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const gateText = (g: { pass: boolean; reason: string }) => `${g.pass ? 'pass' : 'fail'}: ${g.reason}`.slice(0, 500);
  await createRecord(
    'lead_scores',
    scoreId,
    {
      status: 'scored',
      business_id: businessId,
      ...score.points,
      readiness_areas: Object.fromEntries(Object.entries(score.areas).map(([k, a]) => [k, `${a.level}: ${a.reason}`.slice(0, 500)])),
      ready: score.ready,
      total: score.total,
      evidence_confidence: score.evidence_confidence,
      band: score.band,
      gate_results: {
        identity: gateText(score.gates.identity),
        evidence: gateText(score.gates.evidence),
        contact_route: gateText(score.gates.contact_route),
        readiness: gateText(score.gates.readiness),
      },
      explanations: score.explanations,
      model_version: OPPORTUNITY_MODEL,
    },
    { now }
  );

  const founderDecided = biz.status === 'approved' || biz.status === 'rejected';
  await updateRecord(
    'businesses',
    businessId,
    {
      identity_status: identity.status,
      identity_keys: keys,
      canonical_social_links: links.slice(0, 10),
      ...(routes.email ? { public_email: routes.email.slice(0, 254) } : {}),
      ...(routes.whatsapp ? { public_whatsapp: routes.whatsapp.slice(0, 30) } : {}),
      ...(routes.phone ? { public_phone: routes.phone.slice(0, 40) } : {}),
      ...(routes.source ? { routes_source: routes.source } : {}),
      ...(founderDecided ? {} : { status: score.gates_passed ? 'qualified' : 'blocked' }),
    },
    { actor: opts.actor, now }
  );

  return { business_id: businessId, identity_status: identity.status, score, score_id: scoreId, website_checked: reachable, routes, decision_maker: decisionMaker, signals, socials: { instagram: keys.some((k) => k.startsWith('instagram:')), facebook: keys.some((k) => k.startsWith('facebook:')), linkedin: keys.some((k) => k.startsWith('linkedin:')) }, website };
}

export interface LatestScore {
  id: string;
  total: number;
  band: string;
  /** Points per category; which categories exist depends on model_version. */
  points: Record<string, number>;
  evidence_confidence: number | null;
  gate_results: Record<string, string>;
  explanations: Record<string, string>;
  /** Six readiness areas (opportunity-v1): "strong: reason". */
  readiness_areas: Record<string, string>;
  ready: boolean | null;
  created: string;
  model_version: string;
}

export async function latestScore(businessId: string): Promise<LatestScore | null> {
  const db = await getDb();
  const snap = await db.collection('lead_scores').where('business_id', '==', businessId).limit(50).get();
  if (snap.empty) return null;
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown> & { id: string });
  docs.sort((a, b) => (toDate(b.created)?.getTime() ?? 0) - (toDate(a.created)?.getTime() ?? 0));
  const s = docs[0];
  return {
    id: s.id,
    total: Number(s.total),
    band: String(s.band),
    points: Object.fromEntries(
      ['growth', 'problem', 'motivation', 'readiness', 'service_fit', 'capacity', 'access', 'competition', 'intent', 'specificity', 'fit', 'urgency', 'pain', 'freshness', 'solution_fit', 'commercial', 'decision_maker', 'contact']
        .filter((k) => typeof s[k] === 'number')
        .map((k) => [k, Number(s[k])])
    ),
    evidence_confidence: typeof s.evidence_confidence === 'number' ? s.evidence_confidence : null,
    gate_results: (s.gate_results as Record<string, string>) ?? {},
    explanations: (s.explanations as Record<string, string>) ?? {},
    readiness_areas: (s.readiness_areas as Record<string, string>) ?? {},
    ready: typeof s.ready === 'boolean' ? s.ready : null,
    created: toDate(s.created)?.toISOString() ?? '',
    model_version: String(s.model_version),
  };
}

/** v4.4 Phase 3 gate: failed verification blocks approval. */
export async function decideLead(businessId: string, decision: 'approved' | 'rejected', actor: string, now?: Date) {
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');
  if (decision === 'approved') {
    const s = await latestScore(businessId);
    if (!s) throw new CaptureError('Check this lead first. PAL approves only leads that passed verification.');
    const failed = Object.entries(s.gate_results).filter(([, v]) => v.startsWith('fail'));
    if (failed.length || s.band === 'Rejected') {
      throw new CaptureError(
        `Approval blocked: this lead failed ${failed.map(([k]) => k.replace('_', ' ')).join(', ') || 'scoring (under 50 points)'}. Fix that first.`
      );
    }
  }
  await updateRecord('businesses', businessId, { status: decision }, { actor, now });
}

/** Full picture of one lead for the dashboard. */
export async function leadDetail(businessId: string) {
  const db = await getDb();
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');
  const [ev, sig, contacts, score] = await Promise.all([
    db.collection('evidence_records').where('business_id', '==', businessId).limit(50).get(),
    db.collection('signals').where('business_id', '==', businessId).limit(50).get(),
    db.collection('contacts').where('business_id', '==', businessId).limit(10).get(),
    latestScore(businessId),
  ]);
  return {
    business: {
      id: businessId,
      name: String(biz.name),
      country: String(biz.country),
      niche: String(biz.niche),
      domain: String(biz.normalised_domain ?? ''),
      status: String(biz.status),
      identity_status: String(biz.identity_status),
      links: (biz.canonical_social_links as string[]) ?? [],
    },
    evidence: ev.docs
      .map((d) => {
        const x = d.data();
        return {
          id: d.id,
          source_url: String(x.source_url),
          platform: String(x.platform),
          excerpt: String(x.excerpt),
          kind: String(x.kind),
          observed_date: toDate(x.observed_date)?.toISOString() ?? null,
          published_date: toDate(x.published_date)?.toISOString() ?? null,
        };
      })
      .sort((a, b) => String(b.observed_date).localeCompare(String(a.observed_date))),
    signals: sig.docs.map((d) => {
      const x = d.data();
      return { id: d.id, category: String(x.category), confidence: Number(x.confidence), expiry_date: toDate(x.expiry_date)?.toISOString() ?? null, evidence_ids: x.evidence_ids as string[] };
    }),
    contacts: contacts.docs.map((d) => {
      const x = d.data();
      return { name: String(x.name ?? ''), role: String(x.role ?? ''), source_url: String(x.source_url) };
    }),
    score,
  };
}
