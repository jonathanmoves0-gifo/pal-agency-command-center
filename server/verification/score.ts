/**
 * v4.4 lead scoring: gates first, then 100 points in six categories.
 *
 *   Pain 30 · Freshness 20 · Solution fit 20 · Decision-maker 10 · Contact 10 · Commercial 10
 *   Bands: A+ 90+, A 80–89, B 65–79, C 50–64, Rejected below 50
 *
 * Gates override the score: a lead that fails identity, evidence or contact
 * route is "Rejected" whatever it scores, and cannot be approved. Every
 * point carries a written reason, and nothing is assumed: missing data
 * scores 0 and says so.
 *
 * Pure function: no database, no network, so it is fully testable.
 */
import { isChannelAllowed } from '../../src/config/profiles';
import { isFrontDeskHiring, type SignalCategory } from './classifier';

export const MODEL_VERSION = 'v4.4-rules-1';

export interface ScoreSignal {
  category: SignalCategory;
  confidence: number;
  /** When it was published, or first seen if unknown. */
  date: Date;
  expiry: Date;
  excerpt: string;
  source_url: string;
  platform: string;
}

export interface ScoreInput {
  now: Date;
  country: string;
  nicheActive: boolean;
  nicheName: string;
  identity: { status: 'verified' | 'probable' | 'unverified' | 'rejected'; reason: string };
  signals: ScoreSignal[];
  website: null | {
    url: string;
    reachable: boolean;
    has_booking_tool: boolean;
    booking_tools: string[];
    has_live_chat: boolean;
  };
  hasDomain: boolean;
  decisionMaker: null | { name: string; role: string; source: string };
  routes: { emails: string[]; whatsappShown: boolean; instagram: boolean; facebook: boolean; linkedin: boolean };
  /** Staff count from a company directory (Apollo), if looked up. */
  staffCount?: number;
}

export type Band = 'A+' | 'A' | 'B' | 'C' | 'Rejected';

export interface ScoreResult {
  pain: number;
  freshness: number;
  solution_fit: number;
  decision_maker: number;
  contact: number;
  commercial: number;
  total: number;
  band: Band;
  /** Band from points alone, before gates. */
  points_band: Band;
  gates: { identity: GateResult; evidence: GateResult; contact_route: GateResult };
  gates_passed: boolean;
  explanations: Record<'pain' | 'freshness' | 'solution_fit' | 'decision_maker' | 'contact' | 'commercial', string>;
}

export interface GateResult {
  pass: boolean;
  reason: string;
}

export function bandFor(total: number): Band {
  if (total >= 90) return 'A+';
  if (total >= 80) return 'A';
  if (total >= 65) return 'B';
  if (total >= 50) return 'C';
  return 'Rejected';
}

const PAIN_POINTS: Record<SignalCategory, number> = {
  complaint: 30,
  hiring: 25,
  social_question: 20,
  ads: 15,
  site_change: 10,
};

const LABEL: Record<SignalCategory, string> = {
  complaint: 'complaint about reaching them',
  hiring: 'hiring post',
  social_question: 'unanswered customer question',
  ads: 'running ads',
  site_change: 'website change',
};

const day = 24 * 60 * 60 * 1000;
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const quote = (s: string) => `"${s.replace(/\s+/g, ' ').trim().slice(0, 140)}${s.length > 140 ? '…' : ''}"`;

export function scoreLead(input: ScoreInput): ScoreResult {
  const active = input.signals.filter((s) => s.expiry.getTime() > input.now.getTime());
  const expired = input.signals.length - active.length;

  // ---- Gates (override the score) ----
  const identity: GateResult =
    input.identity.status === 'verified' || input.identity.status === 'probable'
      ? { pass: true, reason: input.identity.reason }
      : { pass: false, reason: input.identity.reason };

  const evidence: GateResult = active.length
    ? { pass: true, reason: `${active.length} current signal${active.length === 1 ? '' : 's'} with a source link and date.` }
    : {
        pass: false,
        reason: input.signals.length
          ? `All ${expired} signal${expired === 1 ? ' has' : 's have'} expired. Look for something newer.`
          : 'No problem signal found in the saved evidence yet.',
      };

  const permitted: string[] = [];
  if (input.routes.emails.length && isChannelAllowed(input.country, 'email')) permitted.push(`email (${input.routes.emails[0]})`);
  if (isChannelAllowed(input.country, 'whatsapp_business', { publicWhatsAppShown: input.routes.whatsappShown })) permitted.push('WhatsApp shown on their site');
  if (input.routes.instagram && isChannelAllowed(input.country, 'instagram')) permitted.push('Instagram');
  if (input.routes.facebook && isChannelAllowed(input.country, 'facebook')) permitted.push('Facebook');
  if (input.routes.linkedin && isChannelAllowed(input.country, 'linkedin')) permitted.push('LinkedIn');
  const contact_route: GateResult = permitted.length
    ? { pass: true, reason: `Can be contacted through: ${permitted.join(', ')}.` }
    : { pass: false, reason: 'No public contact route this country allows (email, social profile, or WhatsApp they show themselves).' };

  // ---- Pain (30) ----
  let pain = 0;
  let painWhy = 'No current problem signal found, so no pain points.';
  let best: ScoreSignal | undefined;
  for (const s of active) {
    const base = s.category === 'hiring' && !isFrontDeskHiring(s.excerpt) ? 18 : PAIN_POINTS[s.category];
    const pts = Math.round(base * s.confidence);
    if (pts > pain) {
      pain = pts;
      best = s;
    }
  }
  if (best) {
    painWhy = `${pain}/30: ${LABEL[best.category]} on ${best.platform} (${fmt(best.date)}): ${quote(best.excerpt)}.`;
  }

  // ---- Freshness (20) ----
  let freshness = 0;
  let freshWhy = 'No current signal, so no freshness points.';
  if (active.length) {
    const newest = active.reduce((a, b) => (a.date > b.date ? a : b));
    const age = Math.max(0, Math.floor((input.now.getTime() - newest.date.getTime()) / day));
    freshness = age <= 3 ? 20 : age <= 7 ? 15 : age <= 14 ? 10 : age <= 30 ? 5 : 0;
    freshWhy = `${freshness}/20: newest signal is ${age} day${age === 1 ? '' : 's'} old (${fmt(newest.date)}).`;
  }

  // ---- Solution fit (20) ----
  let fit = 0;
  const fitWhy: string[] = [];
  if (input.nicheActive) {
    fit += 5;
    fitWhy.push(`+5 ${input.nicheName} is a PAL niche`);
  } else {
    fitWhy.push(`+0 ${input.nicheName} is not an active PAL niche`);
  }
  if (input.website?.reachable) {
    if (!input.website.has_booking_tool) {
      fit += 10;
      fitWhy.push(`+10 no online booking found on ${input.website.url}`);
    } else {
      fitWhy.push(`+0 already has online booking (${input.website.booking_tools.join(', ') || 'found'})`);
    }
    if (!input.website.has_live_chat) {
      fit += 5;
      fitWhy.push('+5 no live chat on the website');
    } else {
      fitWhy.push('+0 already has live chat');
    }
  } else if (!input.hasDomain) {
    fit += 5;
    fitWhy.push('+5 no website on record, so bookings rely on calls and messages (not yet confirmed)');
  } else {
    fitWhy.push('+0 website could not be checked, so no booking gap is counted');
  }

  // ---- Decision-maker (10) ----
  const dm = input.decisionMaker;
  const decision_maker = dm ? (dm.name && dm.role ? 10 : 5) : 0;
  const dmWhy = dm
    ? `${decision_maker}/10: ${dm.name}${dm.role ? `, ${dm.role}` : ''}, named on ${dm.source}.`
    : '0/10: no decision-maker found on a public source. Left empty, never guessed.';

  // ---- Contact (10) ----
  let contact = 0;
  const cWhy: string[] = [];
  if (input.routes.emails.length && isChannelAllowed(input.country, 'email')) {
    contact += 4;
    cWhy.push('+4 public email');
  }
  if (isChannelAllowed(input.country, 'whatsapp_business', { publicWhatsAppShown: input.routes.whatsappShown })) {
    contact += 3;
    cWhy.push('+3 WhatsApp shown publicly');
  }
  const socials = (['instagram', 'facebook', 'linkedin'] as const).filter((c) => input.routes[c] && isChannelAllowed(input.country, c));
  if (socials.length) {
    contact += 3;
    cWhy.push(`+3 social profile (${socials.join(', ')})`);
  }
  contact = Math.min(10, contact);

  // ---- Commercial (10) ----
  let commercial = 0;
  const comWhy: string[] = [];
  if (active.some((s) => s.category === 'ads')) {
    commercial += 5;
    comWhy.push('+5 spends on ads or promotions');
  }
  if (active.some((s) => s.category === 'hiring')) {
    commercial += 3;
    comWhy.push('+3 growing enough to hire');
  }
  if (input.staffCount !== undefined && input.staffCount >= 5) {
    commercial += 2;
    comWhy.push(`+2 about ${input.staffCount} staff (company directory)`);
  }
  commercial = Math.min(10, commercial);

  const total = pain + freshness + fit + decision_maker + contact + commercial;
  const points_band = bandFor(total);
  const gates_passed = identity.pass && evidence.pass && contact_route.pass;

  return {
    pain,
    freshness,
    solution_fit: fit,
    decision_maker,
    contact,
    commercial,
    total,
    points_band,
    band: gates_passed ? points_band : 'Rejected',
    gates: { identity, evidence, contact_route },
    gates_passed,
    explanations: {
      pain: painWhy,
      freshness: freshWhy,
      solution_fit: `${fit}/20: ${fitWhy.join('; ')}.`,
      decision_maker: dmWhy,
      contact: contact ? `${contact}/10: ${cWhy.join('; ')}.` : '0/10: no permitted public contact route found.',
      commercial: commercial ? `${commercial}/10: ${comWhy.join('; ')}.` : '0/10: no sign of ad spend, hiring or size found.',
    },
  };
}
