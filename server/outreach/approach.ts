/**
 * Approach (Audit & Plan v5.0 §6, §10; blueprint §10): the recheck before
 * outreach, the mini business-improvement diagnosis, and a short personal
 * message for Jonathan to edit and send himself.
 *
 * Rules the text must keep:
 * - Every observation comes from stored evidence, with its date. Nothing is
 *   invented: no lost customers or revenue, no budgets, no names not on the
 *   business's own website.
 * - When PAL cannot confirm a request is still open, the message does not
 *   assume it is ("if you've already found someone, please ignore this").
 * - No pressure, an honest sender, and an easy opt-out.
 * Pure functions: no database, no network.
 */
import type { PalService } from '../verification/intent';
import type { Area, AreaResult, CompetitionLevel } from '../verification/opportunity';
import type { ScoreSignal } from '../verification/score';

export type Answer = 'yes' | 'no' | 'uncertain' | 'not_applicable';
export type QuestionKey = 'replied' | 'provider_chosen' | 'done' | 'new_update' | 'still_open' | 'still_relevant';
export const QUESTIONS: Record<QuestionKey, string> = {
  replied: 'Has the buyer replied to anyone?',
  provider_chosen: 'Have they chosen a provider?',
  done: 'Is the project done?',
  new_update: 'Is there a new update?',
  still_open: 'Is it still open?',
  still_relevant: 'Is the problem still relevant?',
};

/** What Jonathan recorded when he opened the post (Review → Record what you saw). */
export interface FounderCheck {
  open_status: 'open' | 'closed' | 'uncertain' | null;
  provider_chosen: boolean | null;
  competition_providers: number | null;
  last_buyer_activity_at: Date | null;
  last_update_at: Date | null;
  last_verified_at: Date | null;
}

export type LeadKind = 'buyer' | 'evaluating' | 'motivation' | 'growth';

export interface Lead {
  kind: LeadKind;
  signal: ScoreSignal;
}

const fmtDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const short = (s: string, n = 110) => {
  const t = s.replace(/^(Website of|Google review of)[^:]*:\s*/i, '').replace(/^["“]|["”]$/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, '')}…` : t;
};
const CLOSED = /\b(found (someone|a provider|an agency)|no longer (needed|looking)|position (has been )?filled|closed|thanks (everyone|all),? (sorted|done))\b/i;

/** The signal the approach is built on: a request first, then motivation, then growth. Dated and current only. */
export function pickLead(signals: ScoreSignal[], now: Date): Lead | null {
  const current = signals.filter((s) => s.dateKnown && s.expiry.getTime() > now.getTime() && s.platform !== 'maps');
  const newest = (xs: ScoreSignal[]) => [...xs].sort((a, b) => b.date.getTime() - a.date.getTime())[0];
  const buyer = newest(current.filter((s) => s.cls === 'A'));
  if (buyer) return { kind: 'buyer', signal: buyer };
  const evaluating = newest(current.filter((s) => s.cls === 'B'));
  if (evaluating) return { kind: 'evaluating', signal: evaluating };
  const motive = newest(current.filter((s) => s.cls === 'C' && s.motivation));
  if (motive) return { kind: 'motivation', signal: motive };
  const growth = newest(current.filter((s) => s.cls === 'D'));
  if (growth) return { kind: 'growth', signal: growth };
  const problem = newest(current.filter((s) => s.cls === 'C'));
  return problem ? { kind: 'motivation', signal: problem } : null;
}

export interface Recheck {
  answers: Record<QuestionKey, { answer: Answer; note: string }>;
  /** The message must not assume the request is still active. */
  uncertain: boolean;
  /** Reasons not to approach at all. */
  blockers: string[];
}

/** The six questions (plan §6). PAL can't open Facebook, Reddit or LinkedIn: what it can't see is Uncertain. */
export function recheck(lead: Lead, check: FounderCheck | null, now: Date): Recheck {
  const s = lead.signal;
  const request = lead.kind === 'buyer' || lead.kind === 'evaluating';
  const after = (d: Date | null) => Boolean(d && d.getTime() > s.date.getTime());
  const notSeen = `PAL can't see replies on ${s.platform}. Open the post and record what you saw.`;
  const a: Recheck['answers'] = {
    replied: !request
      ? { answer: 'not_applicable', note: 'Not a public request.' }
      : after(check?.last_buyer_activity_at ?? null)
        ? { answer: 'yes', note: `Active again on ${fmtDay(check!.last_buyer_activity_at!)}.` }
        : { answer: 'uncertain', note: notSeen },
    provider_chosen:
      check?.provider_chosen === true
        ? { answer: 'yes', note: 'You recorded that they chose a provider.' }
        : check && check.provider_chosen === false && (check.open_status || check.competition_providers !== null)
          ? { answer: 'no', note: 'You checked and no provider was chosen.' }
          : request
            ? { answer: 'uncertain', note: notSeen }
            : { answer: 'not_applicable', note: 'No public request, so no visible providers.' },
    done:
      CLOSED.test(s.excerpt) || check?.open_status === 'closed'
        ? { answer: 'yes', note: 'The post or your check says it is closed or sorted.' }
        : { answer: 'uncertain', note: 'Nothing says it is finished; PAL cannot confirm it is not.' },
    new_update: after(check?.last_update_at ?? null)
      ? { answer: 'yes', note: `Updated on ${fmtDay(check!.last_update_at!)}.` }
      : { answer: 'uncertain', note: 'No newer update recorded.' },
    still_open: s.deadline
      ? s.deadline.getTime() > now.getTime()
        ? { answer: 'yes', note: `Deadline ${fmtDay(s.deadline)}.` }
        : { answer: 'no', note: `Deadline passed on ${fmtDay(s.deadline)}.` }
      : check?.open_status === 'open'
        ? { answer: 'yes', note: 'You checked and it is open.' }
        : check?.open_status === 'closed'
          ? { answer: 'no', note: 'You recorded that it is closed.' }
          : request
            ? { answer: 'uncertain', note: notSeen }
            : { answer: 'not_applicable', note: 'Not a request that opens or closes.' },
    still_relevant:
      s.expiry.getTime() > now.getTime()
        ? { answer: 'yes', note: `Signal from ${fmtDay(s.date)}, still current.` }
        : { answer: 'no', note: `Signal from ${fmtDay(s.date)} has expired.` },
  };
  const blockers: string[] = [];
  if (a.provider_chosen.answer === 'yes') blockers.push('They have already chosen a provider.');
  if (a.done.answer === 'yes') blockers.push('The project is closed or sorted.');
  if (a.still_open.answer === 'no') blockers.push(a.still_open.note);
  if (a.still_relevant.answer === 'no') blockers.push(a.still_relevant.note);
  const uncertain = request && (a.still_open.answer !== 'yes' || a.provider_chosen.answer !== 'no');
  return { answers: a, uncertain, blockers };
}

const SERVICE_HELP: Record<PalService, { help: string; topic: string }> = {
  automation: { help: 'set up online booking, automatic reminders and follow-ups, and connect the tools a team already uses', topic: 'bookings, enquiries and follow-ups' },
  intelligence: { help: 'build AI assistants that answer enquiries and book appointments on WhatsApp, the website or the phone', topic: 'answering enquiries and booking appointments' },
  digital: { help: 'build websites and booking pages that turn visitors into enquiries', topic: 'the website and online bookings' },
};

const AUDIENCE: Record<string, { plural: string; customers: string }> = {
  dental: { plural: 'dental practices', customers: 'patients' },
  home_services: { plural: 'home-services businesses', customers: 'customers' },
};

export interface DraftInput {
  now: Date;
  name: string;
  niche: string;
  lead: Lead;
  recheck: Recheck;
  areas: Record<Area, AreaResult>;
  website: null | { online_booking: boolean; live_chat: boolean };
  reviewComplaints: number;
  decisionMaker: { name: string; role: string; source: string } | null;
  channel: 'email' | 'whatsapp_business' | 'instagram' | 'facebook' | 'linkedin';
  competition: CompetitionLevel;
  /** PAL's own website, once it is live. */
  palWebsite: string | null;
}

export interface Draft {
  subject: string;
  text: string;
  service: PalService;
  diagnosis: Record<'doing' | 'opportunity' | 'evidence' | 'help' | 'first_step' | 'why_now', string>;
}

/** The mini diagnosis and the message (blueprint §10). */
export function buildDraft(d: DraftInput): Draft {
  const s = d.lead.signal;
  // Growth news and website gaps name no service: booking and follow-up automation is the first offer.
  const service: PalService = (d.lead.kind !== 'growth' && s.service) || 'automation';
  const { help, topic } = SERVICE_HELP[service];
  const aud = AUDIENCE[d.niche] ?? { plural: 'businesses like yours', customers: 'customers' };
  const when = fmtDay(s.date);
  const quote = short(s.excerpt);
  const gap = Boolean(d.website && !d.website.online_booking && !d.website.live_chat);

  // ---- Diagnosis: only what the evidence shows; the rest says Unknown. ----
  const doing =
    d.lead.kind === 'growth'
      ? `Growing: "${quote}" (${s.platform}, ${when}).`
      : d.areas.growth.level === 'strong' || d.areas.growth.level === 'supporting'
        ? d.areas.growth.reason
        : d.lead.kind === 'buyer'
          ? `Looking for a provider: "${quote}" (${s.platform}, ${when}).`
          : d.lead.kind === 'evaluating'
            ? `Comparing or replacing tools (${s.platform}, ${when}).`
            : `Working to improve how it runs: "${quote}" (${s.platform}, ${when}).`;
  const opp: string[] = [];
  if (d.areas.problem.level !== 'unknown') opp.push(d.areas.problem.reason);
  if (d.areas.motivation.level === 'strong' || d.areas.motivation.level === 'supporting') opp.push(d.areas.motivation.reason);
  const opportunity = opp.length ? opp.join(' ') : 'Unknown: no specific problem found beyond the signal itself.';
  const sources = [s.source_url, d.areas.problem.source, d.areas.growth.source].filter((x, i, a): x is string => Boolean(x) && a.indexOf(x) === i);
  const why_now =
    d.recheck.uncertain
      ? `The signal is from ${when}, but PAL could not confirm it is still open, so the message does not assume it.`
      : `The signal is from ${when} and still current${d.competition === 'low' || d.competition === 'unknown' ? (d.competition === 'unknown' ? '; competition not visible' : '; few providers have responded') : `; competition is ${d.competition}`}.`;
  const firstStep = `A 15-minute call about how ${topic} work today, with one or two ideas they can use either way.`;

  // ---- Message ----
  const hello = d.decisionMaker?.name ? `Hello ${d.decisionMaker.name},` : `Hello ${d.name} team,`;
  let opening: string;
  if (d.lead.kind === 'buyer') {
    opening = d.recheck.uncertain
      ? `I came across your post from ${when} about ${topic}. I don't know whether you've already found someone; if you have, please ignore this.`
      : `I saw your post from ${when} asking for help with ${topic}.`;
  } else if (d.lead.kind === 'evaluating') {
    opening = d.recheck.uncertain
      ? `I came across your post from ${when} comparing options for ${topic}. If you've already decided, please ignore this.`
      : `I saw that you're comparing options for ${topic} (your post from ${when}).`;
  } else if (d.lead.kind === 'growth') {
    opening = `I came across ${d.name}'s news from ${when}: "${quote}". Congratulations.\nAs a ${d.niche === 'dental' ? 'practice' : 'business'} grows, keeping ${topic} in one place usually takes more work.`;
  } else {
    opening = `I read your post from ${when}: "${quote}"`;
  }
  const observed: string[] = [];
  if (gap) observed.push(`I also noticed that ${aud.customers} can't book online on your website today; they need to call or message.`);
  else if (d.reviewComplaints > 0) observed.push(`A recent Google review also mentions trouble getting through.`);
  const pal = `At PAL Technologies we help ${aud.plural} ${help}.`;
  const ask = `Would you be open to a 15-minute call about how ${topic} work for you today? I'd share one or two ideas you could use either way.`;
  const sign = ['Jonathan', 'PAL Technologies', ...(d.palWebsite ? [d.palWebsite] : [])].join('\n');
  const optOut = `If you'd rather not hear from me, just reply "no" and I won't contact you again.`;
  const paras = [hello, opening, ...observed, pal, ask, sign, optOut];
  const text = d.channel === 'email' ? paras.join('\n\n') : paras.filter((p) => p !== sign).concat(`Jonathan, PAL Technologies${d.palWebsite ? ` (${d.palWebsite})` : ''}`).join('\n\n');

  return {
    subject: d.lead.kind === 'growth' ? `An idea for ${d.name} as you grow` : `An idea for ${d.name}'s ${topic}`,
    text,
    service,
    diagnosis: {
      doing,
      opportunity,
      evidence: sources.map((u) => `${u}`).join(' · ') || 'Unknown.',
      help: `${service === 'automation' ? 'PAL Automation' : service === 'intelligence' ? 'PAL Intelligence' : 'PAL Digital'}: ${help}.`,
      first_step: firstStep,
      why_now,
    },
  };
}
