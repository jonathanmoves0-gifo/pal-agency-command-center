/**
 * Qualification (Audit & Plan v5.0 §7, blueprint §8): six readiness areas and
 * the 100-point opportunity score.
 *
 *   Growth or change 15 · Problem 20 · Improvement motivation 20 ·
 *   Buying or project readiness 15 · PAL service fit 10 · Capacity 10 ·
 *   Decision-maker/contact access 5 · Competition and timing 5
 *   80–100 priority for review · 65–79 investigate · 50–64 monitor · below 50 deprioritise
 *
 * Each area is Strong (a direct, dated source says it), Supporting (an
 * indirect source suggests it), Unknown (nothing found: the default, always
 * shown) or Contradictory (sources disagree; blocks the lead until Jonathan
 * decides). Nothing unknown is guessed: inferences say "likely, because…".
 *
 * The gates and evidence confidence come from scoreLead unchanged, so a high
 * score never overrides failed verification, and freshness stays a gate.
 * Pure function: no database, no network.
 */
import { SERVICE_LABEL } from './intent';
import { bandFor, scoreLead, type Band, type GateResult, type ScoreInput, type ScoreSignal } from './score';

export const OPPORTUNITY_MODEL = 'opportunity-v1';

export type Level = 'strong' | 'supporting' | 'unknown' | 'contradictory';
export type Area = 'fit' | 'growth' | 'problem' | 'motivation' | 'capacity' | 'access';
export interface AreaResult {
  level: Level;
  reason: string;
  source: string | null;
}

export interface OpportunityInput extends ScoreInput {
  /** dental or home_services: the first industries in the plan. */
  focusIndustry: boolean;
  /** The Google Maps listing, if the business is on the business list. */
  place: null | { branches: number; reviews_count: number | null; rating: number | null; maps_url: string };
  /** What PAL saw on the business's own website. */
  website: null | { reachable: boolean; online_booking: boolean; live_chat: boolean; booking_tools: string[]; url: string };
  /** What Jonathan recorded when he opened the post (Review → Record what you saw). */
  competition: null | { providers: number | null; provider_chosen: boolean; open_status: 'open' | 'closed' | 'uncertain' | null };
}

export type PartKey = 'growth' | 'problem' | 'motivation' | 'readiness' | 'service_fit' | 'capacity' | 'access' | 'competition';
export const PART_MAX: Record<PartKey, number> = { growth: 15, problem: 20, motivation: 20, readiness: 15, service_fit: 10, capacity: 10, access: 5, competition: 5 };

export interface OpportunityResult {
  points: Record<PartKey, number>;
  total: number;
  evidence_confidence: number;
  band: Band;
  points_band: Band;
  /** Priority / Investigate / Monitor / Deprioritise, from points alone. */
  tier: string;
  areas: Record<Area, AreaResult>;
  /** Never "ready" unless Motivation is Strong and Capacity at least Supporting (§7). */
  ready: boolean;
  gates: { identity: GateResult; evidence: GateResult; contact_route: GateResult; readiness: GateResult };
  gates_passed: boolean;
  explanations: Record<PartKey | 'evidence_confidence', string>;
}

const day = 86_400_000;
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const quote = (s: string) => `"${s.replace(/\s+/g, ' ').trim().slice(0, 120)}${s.length > 120 ? '…' : ''}"`;
const isReview = (s: ScoreSignal) => s.platform === 'maps';
const JOB_AD = /\b(hiring|vacanc(y|ies)|we are recruiting|receptionist|front desk|office (manager|administrator)|operations (manager|coordinator))\b/i;

export type CompetitionLevel = 'low' | 'moderate' | 'high' | 'saturated' | 'unknown';
/** Plan §10: counted from what can be seen; replies not seen means Unknown, not Low. */
export function competitionLevel(c: OpportunityInput['competition']): CompetitionLevel {
  if (c?.provider_chosen) return 'saturated';
  if (!c || c.providers === null) return 'unknown';
  if (c.providers <= 2) return 'low';
  if (c.providers <= 5) return 'moderate';
  if (c.providers <= 15) return 'high';
  return 'saturated';
}

export function tierFor(total: number): string {
  if (total >= 80) return 'Priority for review';
  if (total >= 65) return 'Investigate further';
  if (total >= 50) return 'Monitor';
  return 'Deprioritise';
}

export function scoreOpportunity(input: OpportunityInput): OpportunityResult {
  const base = scoreLead(input);
  const now = input.now;
  const active = input.signals.filter((s) => s.expiry.getTime() > now.getTime());
  const dated = active.filter((s) => s.dateKnown);
  const newest = (xs: ScoreSignal[]) => [...xs].sort((a, b) => b.date.getTime() - a.date.getTime())[0];
  const at = (s: ScoreSignal) => `${s.platform}, ${s.dateKnown ? fmt(s.date) : 'date unknown'}`;
  const site = input.website;
  const gap = Boolean(site?.reachable && !site.online_booking && !site.live_chat);

  // ---- A. Business fit ----
  let fit: AreaResult;
  const listed = Boolean(input.place) || Boolean(site?.reachable);
  if (listed && input.focusIndustry && input.countryActive && input.identity.status !== 'unverified' && input.identity.status !== 'rejected') {
    fit = { level: 'strong', reason: `${input.place ? 'Listed and open on Google Maps' : 'Its website is live'}, in a focus industry and a PAL market.`, source: input.place?.maps_url ?? site?.url ?? null };
  } else if (input.identity.status === 'verified' || input.identity.status === 'probable') {
    fit = { level: 'supporting', reason: input.focusIndustry ? 'Identity confirmed from social profiles only; no website or Maps listing checked.' : 'A real business, but outside the first industries (dental, home services).', source: site?.url ?? null };
  } else {
    fit = { level: 'unknown', reason: 'Not confirmed as a trading business yet.', source: null };
  }

  // ---- B. Growth or change ----
  const growthDated = newest(dated.filter((s) => s.cls === 'D' && !isReview(s)));
  const growthUndated = newest(active.filter((s) => s.cls === 'D' && !s.dateKnown));
  const jobAd = newest(active.filter((s) => s.cls === 'E' && JOB_AD.test(s.excerpt)));
  const growth: AreaResult = growthDated
    ? { level: 'strong', reason: `Dated announcement (${at(growthDated)}): ${quote(growthDated.excerpt)}.`, source: growthDated.source_url }
    : growthUndated
      ? { level: 'supporting', reason: `Growth news with no known date: ${quote(growthUndated.excerpt)}.`, source: growthUndated.source_url }
      : jobAd
        ? { level: 'supporting', reason: `Hiring for front-desk or operations staff (${at(jobAd)}).`, source: jobAd.source_url }
        : { level: 'unknown', reason: 'No growth or change news found.', source: null };

  // ---- C. Problem ----
  const ownWords = newest(dated.filter((s) => s.cls === 'C' && !isReview(s) && s.ownerVoice && !s.motivation));
  const reviews = dated.filter((s) => s.cls === 'C' && isReview(s));
  let problem: AreaResult;
  if (ownWords) problem = { level: 'strong', reason: `The business describes it itself (${at(ownWords)}): ${quote(ownWords.excerpt)}.`, source: ownWords.source_url };
  else if (reviews.length >= 2) problem = { level: 'strong', reason: `${reviews.length} recent customer reviews describe it, newest ${fmt(newest(reviews).date)}.`, source: newest(reviews).source_url };
  else if (reviews.length === 1) problem = { level: 'supporting', reason: `One recent customer review (${fmt(reviews[0].date)}): ${quote(reviews[0].excerpt)}.`, source: reviews[0].source_url };
  else if (gap) problem = { level: 'supporting', reason: 'Likely, because its website offers no online booking and no live chat: customers must phone or message.', source: site!.url };
  else problem = { level: 'unknown', reason: 'No problem found in its own words, its reviews or its website.', source: null };

  // ---- D. Motivation ----
  const closed = input.competition?.provider_chosen || input.competition?.open_status === 'closed';
  const buyer = newest(dated.filter((s) => s.cls === 'A'));
  const motive = newest(dated.filter((s) => s.cls === 'C' && s.motivation));
  const evaluating = newest(active.filter((s) => s.cls === 'B'));
  let motivation: AreaResult;
  if (closed && (buyer || motive || evaluating)) {
    motivation = { level: 'contradictory', reason: input.competition?.provider_chosen ? 'You recorded that they have already chosen a provider.' : 'You recorded that the post is closed.', source: null };
  } else if (buyer) {
    motivation = { level: 'strong', reason: `${buyer.procurement ? 'Formal tender or RFP' : 'Asks for a provider'} (${at(buyer)}): ${quote(buyer.excerpt)}.`, source: buyer.source_url };
  } else if (motive) {
    motivation = { level: 'strong', reason: `Says it wants to improve (${at(motive)}): ${quote(motive.excerpt)}.`, source: motive.source_url };
  } else if (evaluating) {
    motivation = { level: 'supporting', reason: `Comparing or replacing tools (${at(evaluating)}).`, source: evaluating.source_url };
  } else if (jobAd) {
    motivation = { level: 'supporting', reason: `Likely, because it is hiring for the front desk or operations (${at(jobAd)}).`, source: jobAd.source_url };
  } else {
    motivation = { level: 'unknown', reason: 'Nothing shows the business wants to change how it works.', source: null };
  }

  // ---- E. Project capacity ----
  const tender = active.find((s) => s.procurement);
  let capacity: AreaResult;
  if (input.place && input.place.branches >= 2) capacity = { level: 'strong', reason: `${input.place.branches} branches listed on Google Maps.`, source: input.place.maps_url };
  else if (tender) capacity = { level: 'strong', reason: 'Issued a formal tender or RFP.', source: tender.source_url };
  else if (site?.booking_tools.length) capacity = { level: 'strong', reason: `Already pays for software (${site.booking_tools.join(', ')}).`, source: site.url };
  else if (input.place?.reviews_count && input.place.reviews_count >= 50) capacity = { level: 'supporting', reason: `Steady trade: ${input.place.reviews_count} Google reviews.`, source: input.place.maps_url };
  else capacity = { level: 'unknown', reason: 'No branches, budget, tender or paid software found. Revenue is never guessed.', source: null };

  // ---- F. Decision-maker access ----
  const dm = input.decisionMaker;
  const access: AreaResult =
    dm && dm.name && dm.role && base.gates.contact_route.pass
      ? { level: 'strong', reason: `${dm.name}, ${dm.role}, named on their own website, plus a public business contact.`, source: dm.source }
      : base.gates.contact_route.pass
        ? { level: 'supporting', reason: `A public business contact only. ${base.gates.contact_route.reason}`, source: null }
        : { level: 'unknown', reason: 'No named person and no permitted public contact.', source: null };

  const areas: Record<Area, AreaResult> = { fit, growth, problem, motivation, capacity, access };
  const lv = (a: AreaResult, strong: number, supporting: number) => (a.level === 'strong' ? strong : a.level === 'supporting' ? supporting : 0);

  // ---- Points ----
  const points: Record<PartKey, number> = { growth: lv(growth, 15, 7), problem: lv(problem, 20, 10), motivation: lv(motivation, 20, 10), readiness: 0, service_fit: 0, capacity: lv(capacity, 10, 5), access: lv(access, 5, 3), competition: 0 };

  // Buying or project readiness (15): how close to a purchase the best current signal is.
  let readyWhy = '0/15: no request, comparison or stated plan to change.';
  const evalDated = newest(dated.filter((s) => s.cls === 'B'));
  if (motivation.level !== 'contradictory') {
    if (buyer) {
      const left = buyer.deadline ? Math.ceil((buyer.deadline.getTime() - now.getTime()) / day) : null;
      points.readiness = Math.min(15, 9 + Math.round(buyer.specificity * 4) + (left !== null && left >= 0 && left <= 14 ? 2 : buyer.urgent ? 2 : 0));
      readyWhy = `${points.readiness}/15: asking for a provider now${buyer.specifics.length ? ` (${buyer.specifics.join('; ')})` : ''}${left !== null && left >= 0 ? `, deadline in ${left} days` : ''}.`;
    } else if (evalDated) {
      points.readiness = Math.min(15, 6 + Math.round(evalDated.specificity * 4));
      readyWhy = `${points.readiness}/15: comparing or replacing tools (${fmt(evalDated.date)}).`;
    } else if (motive) {
      points.readiness = 5;
      readyWhy = '5/15: says it wants to improve, but has not asked for a provider.';
    }
  } else {
    readyWhy = `0/15: ${motivation.reason}`;
  }

  // PAL service fit (10).
  const named = newest(dated.filter((s) => ['A', 'B', 'C'].includes(s.cls) && s.service && !isReview(s)));
  const fitWhy: string[] = [];
  if (named?.service) {
    points.service_fit += 6;
    fitWhy.push(`+6 needs what ${SERVICE_LABEL[named.service]} sells`);
  } else if (gap || reviews.length) {
    points.service_fit += 4;
    fitWhy.push(`+4 ${gap ? 'no online booking or chat' : 'customers report slow replies or missed calls'}: what PAL Automation fixes`);
  } else fitWhy.push('+0 no need matching a PAL service found');
  if (input.focusIndustry) {
    points.service_fit += 2;
    fitWhy.push('+2 focus industry');
  }
  if (input.countryActive) {
    points.service_fit += 2;
    fitWhy.push('+2 PAL market');
  }

  // Competition and timing (5).
  let compWhy: string;
  const c = input.competition;
  const first = newest(dated.filter((s) => ['A', 'B', 'C', 'D'].includes(s.cls)));
  if (c?.provider_chosen) compWhy = '0/5: a provider has already been chosen.';
  else if (c && c.providers !== null) {
    const level = competitionLevel(c);
    points.competition = { low: 5, moderate: 3, high: 1, saturated: 0, unknown: 0 }[level];
    compWhy = `${points.competition}/5: ${level} competition, ${c.providers} provider${c.providers === 1 ? '' : 's'} already responding.`;
  } else if (first && now.getTime() - first.date.getTime() <= 7 * day) {
    points.competition = 2;
    compWhy = '2/5: the signal is under a week old; competition not checked yet.';
  } else compWhy = '0/5: competition not checked (open the post and record what you saw).';

  const total = Object.values(points).reduce((a, b) => a + b, 0);
  const contradictory = (Object.entries(areas) as Array<[Area, AreaResult]>).filter(([, a]) => a.level === 'contradictory');
  const readiness: GateResult = contradictory.length
    ? { pass: false, reason: `Sources disagree on ${contradictory.map(([k]) => k).join(', ')}: ${contradictory[0][1].reason} Decide by hand.` }
    : { pass: true, reason: 'No area has contradictory evidence.' };
  const gates_passed = base.gates_passed && readiness.pass;
  const points_band = bandFor(total);
  const lvWhy = (n: number, max: number, a: AreaResult) => `${n}/${max}: ${a.level === 'unknown' ? 'Unknown. ' : ''}${a.reason}`;

  return {
    points,
    total,
    evidence_confidence: base.evidence_confidence,
    band: gates_passed ? points_band : 'Rejected',
    points_band,
    tier: tierFor(total),
    areas,
    ready: motivation.level === 'strong' && (capacity.level === 'strong' || capacity.level === 'supporting'),
    gates: { ...base.gates, readiness },
    gates_passed,
    explanations: {
      growth: lvWhy(points.growth, 15, growth),
      problem: lvWhy(points.problem, 20, problem),
      motivation: lvWhy(points.motivation, 20, motivation),
      readiness: readyWhy,
      service_fit: `${points.service_fit}/10: ${fitWhy.join('; ')}.`,
      capacity: lvWhy(points.capacity, 10, capacity),
      access: lvWhy(points.access, 5, access),
      competition: compWhy,
      evidence_confidence: base.explanations.evidence_confidence,
    },
  };
}
