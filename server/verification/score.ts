/**
 * Lead scoring, buying-intent model (PAL Buying Intent Engine §9).
 *
 *   Explicit buying intent 35 · Specificity of the request 20 · Business and
 *   service fit 15 · Urgency 10 · Verified decision-maker 10 · Contact 10
 *   Bands: A+ 90+, A 80–89, B 65–79, C 50–64, Rejected below 50
 *
 * Evidence confidence (0–100) is scored separately: how sure PAL is that the
 * evidence is real and current, not how good the lead is.
 *
 * Gates override the score (v4.4): a lead that fails identity, evidence or
 * contact route is "Rejected" whatever it scores, and cannot be approved.
 * The evidence gate needs a current buyer, vendor-evaluation or problem-aware
 * signal: receptionist hiring, ordinary vacancies and business triggers are
 * supporting evidence only and never enough alone.
 *
 * Every point carries a written reason, and nothing is assumed: missing data
 * scores 0 and says so. Pure function: no database, no network.
 */
import { isChannelAllowed } from '../../src/config/profiles';
import { INTENT_LABEL, SERVICE_LABEL, type IntentClass, type PalService } from './intent';

export const MODEL_VERSION = 'intent-v1';

export interface ScoreSignal {
  cls: IntentClass;
  service: PalService | null;
  /** When it was published, or first seen if unknown. */
  date: Date;
  /** True when the publication date is known (not just when PAL saw it). */
  dateKnown: boolean;
  expiry: Date;
  deadline: Date | null;
  excerpt: string;
  source_url: string;
  platform: string;
  specificity: number;
  specifics: string[];
  urgent: boolean;
  procurement: boolean;
  /** The poster says they run or own the business. */
  ownerVoice: boolean;
  /** The business says it wants to improve how it works (motivation, not a complaint). */
  motivation?: boolean;
}

export interface ScoreInput {
  now: Date;
  country: string;
  countryActive: boolean;
  identity: { status: 'verified' | 'probable' | 'unverified' | 'rejected'; reason: string };
  signals: ScoreSignal[];
  decisionMaker: null | { name: string; role: string; source: string };
  routes: { emails: string[]; whatsappShown: boolean; instagram: boolean; facebook: boolean; linkedin: boolean };
  /** The founder confirmed the evidence (opened the post) before it was saved. */
  founderConfirmed: boolean;
}

export type Band = 'A+' | 'A' | 'B' | 'C' | 'Rejected';

export type ScoreKey = 'intent' | 'specificity' | 'fit' | 'urgency' | 'decision_maker' | 'contact';

export interface ScoreResult {
  intent: number;
  specificity: number;
  fit: number;
  urgency: number;
  decision_maker: number;
  contact: number;
  total: number;
  /** 0–100, kept apart from the score. */
  evidence_confidence: number;
  band: Band;
  /** Band from points alone, before gates. */
  points_band: Band;
  gates: { identity: GateResult; evidence: GateResult; contact_route: GateResult };
  gates_passed: boolean;
  explanations: Record<ScoreKey | 'evidence_confidence', string>;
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

export const INTENT_POINTS: Record<IntentClass, number> = { A: 35, B: 25, C: 15, D: 5, E: 0, F: 0 };
const QUALIFYING: IntentClass[] = ['A', 'B', 'C'];

const day = 24 * 60 * 60 * 1000;
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const quote = (s: string) => `"${s.replace(/\s+/g, ' ').trim().slice(0, 140)}${s.length > 140 ? '…' : ''}"`;

export function scoreLead(input: ScoreInput): ScoreResult {
  const active = input.signals.filter((s) => s.expiry.getTime() > input.now.getTime());
  // Freshness is a gate (Audit & Plan v5.0 §6): a buying signal with no known date cannot count as current.
  const undated = active.filter((s) => QUALIFYING.includes(s.cls) && !s.dateKnown);
  const qualifying = active.filter((s) => QUALIFYING.includes(s.cls) && s.dateKnown);
  // The strongest current signal decides intent, specificity and urgency.
  const best = [...active].sort((a, b) => INTENT_POINTS[b.cls] - INTENT_POINTS[a.cls] || b.specificity - a.specificity || b.date.getTime() - a.date.getTime())[0];

  // ---- Gates (override the score) ----
  const identity: GateResult =
    input.identity.status === 'verified' || input.identity.status === 'probable'
      ? { pass: true, reason: input.identity.reason }
      : { pass: false, reason: input.identity.reason };

  // A customer complaint alone is not a qualified lead (blueprint §3): it needs a second, different signal.
  const isReview = (s: ScoreSignal) => s.cls === 'C' && s.platform === 'maps';
  const reviewsOnly = qualifying.length > 0 && qualifying.every(isReview) && !active.some((s) => !isReview(s));

  let evidence: GateResult;
  if (reviewsOnly) {
    evidence = {
      pass: false,
      reason: `Only customer reviews describe the problem (${qualifying.length}). A complaint alone is not enough: PAL needs a second signal, such as growth news, the business's own words, or a request.`,
    };
  } else if (qualifying.length) {
    evidence = { pass: true, reason: `${qualifying.length} current buying signal${qualifying.length === 1 ? '' : 's'} (${[...new Set(qualifying.map((s) => INTENT_LABEL[s.cls].toLowerCase()))].join(', ')}) with a source link.` };
  } else if (undated.length) {
    evidence = { pass: false, reason: 'The buying signal has no known post date, so PAL cannot tell if it is still current. Record the date it was posted.' };
  } else if (active.length) {
    evidence = { pass: false, reason: `Only supporting signals (${[...new Set(active.map((s) => INTENT_LABEL[s.cls].toLowerCase()))].join(', ')}). Hiring, vacancies and business news are never enough buying evidence alone.` };
  } else if (input.signals.length) {
    evidence = { pass: false, reason: 'Every signal has expired or its deadline has passed. Look for something newer.' };
  } else {
    evidence = { pass: false, reason: 'No buying signal found in the saved evidence.' };
  }

  const permitted: string[] = [];
  if (input.routes.emails.length && isChannelAllowed(input.country, 'email')) permitted.push(`email (${input.routes.emails[0]})`);
  if (isChannelAllowed(input.country, 'whatsapp_business', { publicWhatsAppShown: input.routes.whatsappShown })) permitted.push('WhatsApp shown on their site');
  if (input.routes.instagram && isChannelAllowed(input.country, 'instagram')) permitted.push('Instagram');
  if (input.routes.facebook && isChannelAllowed(input.country, 'facebook')) permitted.push('Facebook');
  if (input.routes.linkedin && isChannelAllowed(input.country, 'linkedin')) permitted.push('LinkedIn');
  const contact_route: GateResult = permitted.length
    ? { pass: true, reason: `Can be contacted through: ${permitted.join(', ')}.` }
    : { pass: false, reason: 'No public contact route this country allows (email, social profile, or WhatsApp they show themselves).' };

  // ---- Explicit buying intent (35) ----
  const intent = best ? INTENT_POINTS[best.cls] : 0;
  const intentWhy = best
    ? `${intent}/35: ${INTENT_LABEL[best.cls].toLowerCase()}${best.procurement ? ' (formal procurement notice)' : ''} on ${best.platform} (${fmt(best.date)}): ${quote(best.excerpt)}.`
    : '0/35: no current buying signal.';

  // ---- Specificity (20) ----
  const specificity = best && QUALIFYING.includes(best.cls) ? Math.round(best.specificity * 20) : 0;
  const specWhy = specificity
    ? `${specificity}/20: ${best!.specifics.join('; ')}.`
    : best && QUALIFYING.includes(best.cls)
      ? '0/20: the request names no tool, budget, scope or deadline.'
      : '0/20: no buying request to judge.';

  // ---- Business and service fit (15) ----
  let fit = 0;
  const fitWhy: string[] = [];
  const service = best?.service ?? null;
  if (service && best && QUALIFYING.includes(best.cls)) {
    fit += 10;
    fitWhy.push(`+10 asks for what ${SERVICE_LABEL[service]} sells`);
  } else {
    fitWhy.push('+0 no request matching a PAL service');
  }
  if (input.countryActive) {
    fit += 5;
    fitWhy.push('+5 in a market PAL serves');
  } else {
    fitWhy.push('+0 not in an active PAL market');
  }

  // ---- Urgency (10) ----
  let urgency = 0;
  let urgWhy = '0/10: no deadline, urgency or recent date.';
  if (best && QUALIFYING.includes(best.cls)) {
    const age = Math.max(0, Math.floor((input.now.getTime() - best.date.getTime()) / day));
    const left = best.deadline ? Math.ceil((best.deadline.getTime() - input.now.getTime()) / day) : null;
    if (left !== null && left >= 0 && left <= 14) {
      urgency = 10;
      urgWhy = `10/10: deadline in ${left} day${left === 1 ? '' : 's'} (${fmt(best.deadline!)}).`;
    } else if (best.urgent) {
      urgency = 8;
      urgWhy = '8/10: the post says it is urgent.';
    } else if (best.dateKnown && age <= 7) {
      urgency = 6;
      urgWhy = `6/10: posted ${age} day${age === 1 ? '' : 's'} ago.`;
    } else if (best.dateKnown && age <= 30) {
      urgency = 3;
      urgWhy = `3/10: posted ${age} days ago.`;
    } else if (!best.dateKnown) {
      urgWhy = '0/10: publication date unknown, so no urgency is counted.';
    }
  }

  // ---- Decision-maker (10) ----
  let decision_maker = 0;
  let dmWhy = '0/10: no decision-maker found on a public source. Left empty, never guessed.';
  const dm = input.decisionMaker;
  if (dm && dm.name && dm.role) {
    decision_maker = 10;
    dmWhy = `10/10: ${dm.name}, ${dm.role}, named on ${dm.source}.`;
  } else if (best?.procurement) {
    decision_maker = 5;
    dmWhy = '5/10: issued by the organisation as a formal procurement notice; the person deciding is not named.';
  } else if (best?.ownerVoice) {
    decision_maker = 5;
    dmWhy = '5/10: the poster says they run the business (their own words, not yet verified).';
  } else if (dm) {
    decision_maker = 5;
    dmWhy = `5/10: ${dm.name} named on ${dm.source}, role not stated.`;
  }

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

  // ---- Evidence confidence (0–100, separate) ----
  let conf = 0;
  const confWhy: string[] = [];
  if (best) {
    conf += 30;
    confWhy.push('+30 source link kept');
    if (best.dateKnown) {
      conf += 25;
      confWhy.push('+25 publication date known');
    } else {
      confWhy.push('+0 publication date unknown');
    }
  } else {
    confWhy.push('+0 no current evidence');
  }
  if (input.founderConfirmed) {
    conf += 20;
    confWhy.push('+20 you opened and confirmed the post');
  } else {
    confWhy.push('+0 only the search preview was seen');
  }
  if (input.identity.status === 'verified') {
    conf += 15;
    confWhy.push('+15 business identity verified');
  } else if (input.identity.status === 'probable') {
    conf += 8;
    confWhy.push('+8 business identity probable');
  } else {
    confWhy.push('+0 business identity not confirmed');
  }
  if (contact_route.pass) {
    conf += 10;
    confWhy.push('+10 contact route found');
  }

  const total = intent + specificity + fit + urgency + decision_maker + contact;
  const points_band = bandFor(total);
  const gates_passed = identity.pass && evidence.pass && contact_route.pass;

  return {
    intent,
    specificity,
    fit,
    urgency,
    decision_maker,
    contact,
    total,
    evidence_confidence: conf,
    points_band,
    band: gates_passed ? points_band : 'Rejected',
    gates: { identity, evidence, contact_route },
    gates_passed,
    explanations: {
      intent: intentWhy,
      specificity: specWhy,
      fit: `${fit}/15: ${fitWhy.join('; ')}.`,
      urgency: urgWhy,
      decision_maker: dmWhy,
      contact: contact ? `${contact}/10: ${cWhy.join('; ')}.` : '0/10: no permitted public contact route found.',
      evidence_confidence: `${conf}/100: ${confWhy.join('; ')}.`,
    },
  };
}
