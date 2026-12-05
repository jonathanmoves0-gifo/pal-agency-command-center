/**
 * Buying-intent classifier (PAL Buying Intent Engine).
 *
 * Every post or page is put in one class:
 *   A  Explicit active buyer   – asks for a provider, quote or proposal (incl. RFPs)
 *   B  Vendor evaluation       – replacing or comparing tools / providers
 *   C  Problem-aware buyer     – describes an unresolved problem PAL solves, no purchase stated
 *   D  Business trigger        – funding, expansion, new branch (supporting evidence only)
 *   E  Weak / speculative      – ordinary job vacancies, receptionist hiring, DIY questions
 *   F  Irrelevant              – sellers, job seekers, courses, news, anything else
 *
 * Sellers and job seekers are checked first, because their posts use the
 * same words as buyers ("looking for", "website", "automation").
 * Rule-based on purpose: free, instant and every class comes with the exact
 * words that decided it. Nothing is guessed: no match means F.
 */
import { GROWTH, reviewProblem, websiteSignal } from './signals';

export type IntentClass = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type PalService = 'automation' | 'intelligence' | 'digital';

export const INTENT_LABEL: Record<IntentClass, string> = {
  A: 'Active buyer',
  B: 'Evaluating vendors',
  C: 'Problem-aware',
  D: 'Business trigger',
  E: 'Weak signal',
  F: 'Irrelevant',
};

export const SERVICE_LABEL: Record<PalService, string> = {
  automation: 'PAL Automation',
  intelligence: 'PAL Intelligence',
  digital: 'PAL Digital',
};

/** Days a signal of each class stays current (an RFP deadline overrides this). */
export const INTENT_EXPIRY_DAYS: Record<IntentClass, number> = { A: 30, B: 30, C: 30, D: 60, E: 7, F: 0 };

export interface IntentResult {
  cls: IntentClass;
  label: string;
  service: PalService | null;
  /** The words that decided the class. */
  matched: string;
  reason: string;
  /** 0–1: how specific the request is (tools named, budget, scope, deadline). */
  specificity: number;
  specifics: string[];
  urgent: boolean;
  /** Deadline found in the text (RFPs), ISO date. */
  deadline: string | null;
  procurement: boolean;
}

// ---- Services PAL sells, in the words buyers use ----
const SERVICE_TERMS: Record<PalService, RegExp> = {
  intelligence:
    /\b(ai[- ]?(assistant|agent|receptionist|chat ?bot|automation|voice|employee|solution|system)s?|agentic|chat ?bots?|whats ?app (bot|chatbot|automation)|voice (agent|bot)|virtual receptionist|customer (support|service) automation|llm|gpt[- ]?(assistant|bot)|conversational ai)\b/i,
  automation:
    /\b(crm|hubspot|salesforce|zoho|gohighlevel|go high level|ghl|pipedrive|workflow automation|business automation|process automation|automate|automating|automation|zapier|make\.com|n8n|power automate|api integrations?|integrations?|booking (system|software|tool)|appointment (system|software|booking|scheduling|reminders?)|scheduling (system|software)|lead management|follow-?up automation|erp|practice management (software|system)|dental software|patient (communication|portal|recall)|recall system|jobber|housecall pro|servicetitan|field service (software|management)|dispatch software)\b/i,
  digital:
    /\b(websites?|web ?site|web developer|web designer|web design|website design(er)?|web development|e-?commerce|online (shop|store)|landing pages?|web app|customer portal|portal|wordpress|wix|shopify|webflow|drupal|mobile app|app developer|redesign|(software|platform|system|app|application|feature) development|(web |software |app )?developers?)\b/i,
};

const SERVICE_ORDER: PalService[] = ['intelligence', 'automation', 'digital'];

export function detectService(text: string): PalService | null {
  for (const s of SERVICE_ORDER) if (SERVICE_TERMS[s].test(text)) return s;
  return null;
}

// ---- F: sellers, job seekers, courses ----
const SELLER =
  /\b(we (build|design|develop|create|offer|provide|specialise|specialize|help businesses)|i (build|design|develop|create|offer|help businesses|can build|will build)|our (services|agency|team can|team will|packages?)|(do|does) (you|anyone) need (a |an )?(website|app|chatbot|crm)|if (you|anyone) needs? (a |an )?(website|app)|need a website\?|looking for (clients|businesses|small businesses|companies) (that|who|to)|(dm|inbox|message|whatsapp) (me|us) (for|to get|today)|affordable (website|web design)|for only (r|\$|ksh|ugx|ngn|₦|£)?\s?\d|hire me|my services|i'?m an? (freelance |certified )?(web|software|ai|automation|full[- ]?stack|wordpress|shopify)\s*(developer|designer|expert|specialist|engineer|consultant)|link in (bio|comments)|book a (free )?(call|demo|consultation)|free (audit|consultation)|portfolio|we('| a)re (offering|taking on)|(design|websites?|solutions?|services?|apps?|systems?) for your (business|company|brand)|your business (needs|deserves)|we'?ve got you|meet [a-z]{2,}(?=\. )|if you('re| are) looking for|this video|watch (this|now)|are you an? (digital|agency|freelancer|developer|it service)|channel partners?|who want to build|we help|follow my page|anyone (need|needs|needing) an? |(anyone|anybody) looking for an? [a-z ]{0,30}(developer|designer|expert|specialist|website|crm|automation)|are you looking for|if (anyone|you) (is|are) looking for|\[for hire\]|for hire\b|i can help (you )?with|i speciali[sz]e|send me a message|i'?m an? [a-z ]{0,40}(specialist|expert|developer|designer|consultant|freelancer)|i am an? [a-z ]{0,40}(specialist|expert|developer|designer|consultant|freelancer)|i (built|automated|set up) (an?|my|the)|we'?ve built|my clients|client (websites|projects|work)|(has|have|got) you covered|we('ve| have) been working with|case study|are you (starting|opening)|never been a better time|(at|for|in|of) your (dental |medical )?(practice|clinic))\b/i;
const PARTNER = /\b(co-?founder|business partner|partnership opportunit|equity (partner|only)|revenue share|for (our )?client projects|white[- ]label|subcontract\w*|non-?paid|unpaid|pro bono|to collaborate|collaborat(ion|ions|ive projects)|solution partners)\b/i;
/** Questions about what is out there, not a request to hire anyone. */
const ARTICLE =
  /\b(rfp (template|requirements|software|tools?|trends|responses?|wiki)|(how|guide) to write|respond(ing)? to an? (rfp|tender)|what \d+ real|best [a-z ]{0,30}(software|tools|suppliers|picks)|\d+ best|(this|the) (post|video) (advertises|is a)|the video is|markets itself|official alternative|open[- ]source alternative|our [a-z ]{0,20}saas|why ai is replacing|ai (is )?replacing|is ai going to|are [a-z ]+ starting to|i'?m moderating|panel discussion|someone posts that|explore related topics|feel free to reach out|let'?s connect|drop a comment|every (government )?tender in|monitoring every tender|find a tender integration|presented as|ocr|tender preparation)\b/i;
const CLOSED = /\b(this (rfp|tender|bid) (has )?closed|(rfp|tender|bid)s? closed on|show=closed|bids? due: \d+\/\d+\/\d{4})\b/i;
// "Looking for a reliable GoHighLevel expert?" is an advert's opening line, not a buyer.
const AD_QUESTION = /\b(looking for|need) (an? )?[a-z /&]{0,40}(developer|designer|expert|specialist|agency|freelancer)s?( expert)?\s?\?+/i;
const NOT_A_HIRE = /^(looking for|seeking) (places|ways|ideas|tips|advice|feedback|opinions|thoughts|input)\b/i;
const JOB_SEEKER =
  /\b(looking for (a |an )?(job|work|employment|internship|opportunit(y|ies)|remote (work|job|role)|gigs?)|open to work|job seekers?|looking to join|looking for [a-z ]{0,70}roles|seeking (employment|a role|a position)|(developer|engineer|designer) (based in [a-z ]+ )?looking for (work|a job|opportunit))/i;
const EDUCATION =
  /\b(masterclass|course|training|webinar|bootcamp|tutorial|certification|salary|salaries|how to (become|start an?|learn|choose|hire)|starting an? [a-z ]*agency|agency owners?:|tips for (hiring|choosing)|questions to ask|essential tips|market map|is now writing)\b/i;

// ---- E: ordinary hiring (supporting evidence only) ----
const JOB_POST =
  /\b(we('| a)re hiring|we are hiring|now hiring|vacanc(y|ies)|job (opening|opportunit(y|ies)|alert|advert)|position available|join our team|apply (now|here|via)|send (your )?cv|full[- ]time|part[- ]time|remote job|job title|reports to|#hiring|join (an?|our|the|my) [a-z0-9 ,-]{0,30}team|(mid|senior|junior)[- ](level|to)|\d+\s?(\+|[–-]\s?\d+)?\s?years|creating a role|what we'?re looking for|specialist at|days per week|passionate about|proactive|practical experience|\bva\b|virtual assistant|running an? [a-z ]{0,30}agency)\b/i;
const DIY = /\b(how (do|can|would) i (build|make|create|set up|code|learn)|is it (possible|hard) to build|best (tutorial|course)|planning to build|i'?m (fully )?capable of (making|building)|built (with|using|in) (claude|chatgpt|lovable|replit|cursor)|with an? (claude|chatgpt) session|personal (ai )?assistant|building an? (demo|prototype|mvp))\b/i;

// ---- A: procurement and explicit requests ----
const PROCUREMENT =
  /\b(request for (proposals?|quotations?|information)|rfp\d*|rfq\d*|invitation to (bid|tender)|tender (for|notice|document)|expressions? of interest|\beoi\b|call for proposals|procurement of|bid (document|submission)|terms of reference)\b/i;
const ASK =
  /\b(looking (for|to hire)|seeking|in search of|i need|we need|need (someone|a |an |help)|want to hire|wanting to hire|hiring an? (agency|consultant|freelancer|developer|expert|specialist|partner)|can (anyone|someone|you) (recommend|suggest|build|help)|any recommendations?|recommend(ations)? for|who can (build|help|set ?up|create|automate|do)|who should i hire|where (can|do) i find|quote for|quotation for|get (a )?quotes?|looking to (implement|automate|build|set up|get))\b/i;

// ---- B: vendor evaluation ----
const EVALUATION =
  /\b(alternatives? to|switching (from|to)|switch(ed)? from|replac(e|ed|ing)|moving (away )?from|migrat(e|ing) (from|to)|compar(e|ing)|vs\.?|which (crm|tool|platform|software|provider|agency) (should|is|to)|best (crm|tool|software|platform|provider|agency) for|which [a-z ]{0,30}(tools?|platforms?|software|apps?|providers?|agenc(y|ies)) (are|is|should|do|would)|is there (any|a) (good|professional|reliable|decent)|actually reliable|renewal (is )?coming|unhappy with|frustrated with|fed up with|disappointed (with|in) (our|my))\b/i;

// ---- C: problems PAL solves ----
const PROBLEM =
  /\b(missed (calls|enquir(y|ies)|inquir(y|ies)|leads)|losing (leads|customers|clients|enquir|inquir|business)|lost (leads|enquir|inquir)|can'?t keep up with (enquir|inquir|messages|calls|leads|bookings)|manual(ly)? (follow[- ]?ups?|data entry|booking|invoic)|follow[- ]?ups? (fall|slip|take)|double[- ]bookings?|no[- ]shows|overwhelmed (with|by) (messages|calls|enquir|inquir|dms)|too many (messages|dms|calls|enquir)|repetitive (admin|tasks|work)|disconnected (systems|tools)|systems? (don'?t|do not) talk|after[- ]hours (calls|enquir|inquir)|slow (to )?(respond|response|reply))\b/i;
/** The business says it wants to improve how it works (motivation, blueprint §4 D). */
const MOTIVATION =
  /\b(we(?:'re| are)?|our (team|clinic|practice|company|business)|i(?:'m| am)?) [a-z' ]{0,40}(improv(e|ing)|streamlin(e|ing)|upgrad(e|ing)|moderni[sz](e|ing)|digiti[sz](e|ing)|automat(e|ing)|overhaul(ing)?|fix(ing)?) [a-z' ]{0,30}(booking|appointments?|enquir(y|ies)|inquir(y|ies)|follow[- ]?ups?|front desk|reception|patient experience|customer experience|admin|scheduling|dispatch|quotes?|invoic(es|ing)|systems?|processes|workflows?)\b/i;
const OWNER_VOICE = /\b(my (business|company|shop|clinic|practice|salon|agency|firm|team|store)|our (business|company|shop|clinic|practice|salon|team|store|firm)|i run|i own|we run|i manage)\b/i;

// ---- D: business triggers ----
const TRIGGER =
  /\b(raised \$?\d|funding round|series [abc]|seed round|secured (funding|investment)|new branch|opening (a |our )?(new|second|third) (branch|location|office|clinic|store)|expanding (to|into)|expansion|digital transformation|going digital|launch(ing|ed) (our|a) new)\b/i;

const URGENT = /\b(urgent(ly)?|asap|as soon as possible|immediately|this week|by (monday|tuesday|wednesday|thursday|friday|end of (the )?(week|month))|deadline|closes? on|closing date)\b/i;

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DEADLINE = new RegExp(
  `\\b(?:deadline|closing date|closes?|due|submission[^.]{0,30}?|on or before)[^.\\d]{0,40}?(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS}),?\\s+(20\\d\\d)`,
  'i'
);

function firstMatch(re: RegExp, text: string): string {
  return text.match(re)?.[0] ?? '';
}

/** A request word and a service word close together (same sentence, within ~120 characters). */
function askNearService(text: string): { ask: string; service: PalService } | null {
  const sentences = text.split(/(?<=[.!?\n])\s+|\s+[—–|•]\s+/);
  for (const s of sentences) {
    const ask = s.match(ASK);
    if (!ask) continue;
    const after = s.slice(ask.index ?? 0, (ask.index ?? 0) + 160);
    if (NOT_A_HIRE.test(after)) continue;
    const service = detectService(after);
    if (service) return { ask: after.slice(0, 120).trim(), service };
  }
  return null;
}

function specificsOf(text: string): string[] {
  const found: string[] = [];
  const tool = text.match(/\b(hubspot|salesforce|zoho|gohighlevel|pipedrive|zapier|make\.com|n8n|power automate|wordpress|wix|shopify|webflow|whats ?app|calendly|twilio|grok)\b/i);
  if (tool) found.push(`names a tool (${tool[0]})`);
  const money = text.match(/(\$|£|€|r|ksh|ugx|ngn|₦)\s?\d[\d,.]*\s?(k|m)?\b|\b\d+\s?(k|m)\b\s?(revenue|budget)|\bbudget\b/i);
  if (money) found.push(`mentions money (${money[0].trim()})`);
  const scope = text.match(/\b(handle|answer|book|schedul|integrat|connect|sync|migrat|donation|e-?commerce|online shop|portal|inbound calls|lead (capture|management)|follow[- ]?ups?|reminders?|payments?)\w*/i);
  if (scope) found.push(`describes the job (${scope[0]})`);
  const size = text.match(/\b(\d+)[- ]?(staff|employees|people|locations|branches|clinics|calls|leads|enquiries|inquiries)\b/i);
  if (size) found.push(`gives a size (${size[0]})`);
  if (DEADLINE.test(text)) found.push('gives a deadline');
  return found;
}

export function deadlineOf(text: string): string | null {
  const m = text.match(DEADLINE);
  if (!m) return null;
  const d = new Date(`${m[1]} ${m[2]} ${m[3]} 23:59:00 UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Group or community home pages list many people's posts; none of them is one buyer. */
export function isListingPage(url: string): boolean {
  return /facebook\.com\/groups\/[^/]+\/?$|reddit\.com\/r\/[^/]+\/?$|linkedin\.com\/(company|school)\/[^/]+\/?$/i.test(url.split('?')[0]);
}

export function classifyIntent(raw: string, opts: { url?: string } = {}): IntentResult {
  let text = raw.replace(/\s+/g, ' ').trim();
  // Reddit search snippets run on into a list of other people's posts; read only this one.
  if (opts.url && /reddit\.com/i.test(opts.url)) text = text.replace(/ : r\/\w+/g, '').split(/ · |• |\b\d+\. \d+\. | \.\.\. [A-Z][^.]{0,60} vs /)[0];
  const service = detectService(text);
  const specifics = specificsOf(text);
  const base = {
    service,
    specifics,
    specificity: Math.min(1, specifics.length / 3),
    urgent: URGENT.test(text),
    deadline: deadlineOf(text),
    procurement: false,
  };
  const out = (cls: IntentClass, matched: string, reason: string, extra: Partial<IntentResult> = {}): IntentResult => ({
    ...base,
    cls,
    label: INTENT_LABEL[cls],
    matched: matched.slice(0, 160),
    reason,
    ...extra,
  });

  // Business-first signals (Audit & Plan v5.0 §5) say where they came from in their first words.
  if (/^Google review\b/i.test(text)) {
    const p = reviewProblem(text);
    return p ? out('C', p.matched, p.reason, { service: service ?? 'automation' }) : out('F', '', 'A customer review that describes no problem PAL solves.');
  }
  if (/^Website of\b/i.test(text)) {
    const w = websiteSignal(text);
    return w ? out('D', w.matched, w.reason) : out('F', '', 'Website text with no growth, change or system news.');
  }

  if (opts.url && isListingPage(opts.url)) return out('F', '', 'A group or community page, not one person\'s post.');

  // Guides, templates, tool reviews and opinion pieces talk about buying; nobody is buying.
  const article = firstMatch(ARTICLE, text);
  if (article) return out('F', article, 'An article, guide, template or advert, not a buyer.');

  // Procurement notices are buyers by definition, even when they also say "submit" or "apply".
  const proc = firstMatch(PROCUREMENT, text);
  const closed = firstMatch(CLOSED, text);
  if (proc && closed) return out('E', closed, 'A procurement notice that has already closed.');
  if (proc && service && /\b(evaluation|audit|assessment|research|study) of\b/i.test(text)) {
    return out('E', proc, 'A procurement notice for evaluation or research work, not for building anything.');
  }
  if (proc && service) return out('A', proc, `Formal procurement notice (${proc}) for ${service} work.`, { procurement: true });

  // "How do I build…" is a learner's question, not a seller saying "I build…".
  const diyFirst = firstMatch(DIY, text);
  if (diyFirst) return out('E', diyFirst, 'A do-it-yourself or educational question, not a purchase.');

  const seller = firstMatch(SELLER, text) || firstMatch(AD_QUESTION, text);
  if (seller) return out('F', seller, 'Someone selling services, not buying them.');
  const partner = firstMatch(PARTNER, text);
  if (partner) return out('F', partner, 'Looking for a partner or co-founder, not paying for a service.');
  const seeker = firstMatch(JOB_SEEKER, text);
  if (seeker) return out('F', seeker, 'A person looking for work, not a business buying a service.');
  const edu = firstMatch(EDUCATION, text);
  if (edu) return out('F', edu, 'Course, training, salary or advice content, not a purchase.');

  const job = firstMatch(JOB_POST, text) || (/#hiring\b/i.exec(text)?.[0] ?? '');
  const ask = askNearService(text);
  if (ask && !job) return out('A', ask.ask, `Asks for a provider of ${ask.service} services.`, { service: ask.service });

  const evaluation = firstMatch(EVALUATION, text);
  if (evaluation && service) return out('B', evaluation, `Comparing or replacing ${service} tools or providers.`);

  if (job) return out('E', job, 'An ordinary job vacancy. Supporting evidence only, never enough on its own.');

  const motive = firstMatch(MOTIVATION, text);
  if (motive) return out('C', motive, 'The business says it wants to improve how it works, in an area PAL serves.', { service: service ?? 'automation' });

  const problem = firstMatch(PROBLEM, text);
  if (problem && OWNER_VOICE.test(text)) return out('C', problem, 'A business describing a problem PAL solves, without asking to buy anything.');
  if (problem) return out('E', problem, 'Mentions a problem PAL solves, but not as the business itself.');

  const diy = firstMatch(DIY, text);
  if (diy) return out('E', diy, 'A do-it-yourself or educational question, not a purchase.');

  const trigger = firstMatch(TRIGGER, text) || firstMatch(GROWTH, text);
  if (trigger) return out('D', trigger, 'A business trigger (funding, growth, new branch). Supporting evidence only.');

  if (proc) return out('E', proc, 'A procurement notice, but not for a service PAL sells.');
  return out('F', '', service ? `Mentions ${service} but shows no buying intent.` : 'Nothing PAL sells, and no buying intent.');
}

/** When a signal stops counting: an RFP deadline, or the class's expiry window. */
export function intentExpiry(r: Pick<IntentResult, 'cls' | 'deadline'>, published: Date): Date {
  if (r.deadline) return new Date(r.deadline);
  return new Date(published.getTime() + INTENT_EXPIRY_DAYS[r.cls] * 86_400_000);
}

/** The business says it wants to improve booking, follow-up or its systems. */
export function wantsToImprove(text: string): boolean {
  return MOTIVATION.test(text);
}

/** The poster speaks as the business ("I run…", "my clinic…"). Their own words, not proof. */
export function ownerVoice(text: string): boolean {
  return OWNER_VOICE.test(text);
}
