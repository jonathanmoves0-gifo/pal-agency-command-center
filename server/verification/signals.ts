/**
 * Business-first signals (Audit & Plan v5.0, §5 "Find"): what a business's
 * own website and its customers' reviews say about growth, change and
 * problems PAL solves.
 *
 * These are rules, not guesses: each returns the exact words that matched,
 * and nothing is inferred beyond them. A customer complaint is supporting
 * evidence of a problem; it is never enough alone (see score.ts).
 */

export interface SignalHit {
  kind: 'growth' | 'technology' | 'problem';
  matched: string;
  reason: string;
}

/** Growth and change the business announces itself. */
export const GROWTH =
  /\b(new (branch|clinic|location|office|practice|showroom|depot|outlet|premises)|(second|third|fourth|fifth|another) (branch|clinic|location|office|practice)|now open(ed)? (in|at)|grand opening|opening (soon|shortly) (in|at)|we(?:'ve| have) (moved|relocated|expanded)|(has|have) (expanded|grown) (to|into|our)|now serving|now covering|expanding (to|into|our)|new service area|now offering|introducing our new|launch(ed|ing)? (a |our )?new (service|clinic|branch|location)|bigger (premises|clinic|office))\b/i;

/** The business investing in systems: shows motivation and capacity to spend on technology. */
export const TECHNOLOGY =
  /\b(new (online )?booking (system|platform)|book(ing)? online (is )?now (available|live)|new patient portal|new customer portal|new (app|mobile app) (is )?(live|available)|upgraded our (system|software|website)|new website (is )?(live|launched)|moved to a new (system|software|platform)|digital (check-?in|forms|intake))\b/i;

/** What customers say that PAL can fix: phones, call-backs, booking, slow or no replies. */
export const REVIEW_PROBLEM =
  /\b(no ?one (answers|answered|picks up|picked up)|nobody (answers|answered|picks up|picked up|called back|returned)|(never|didn'?t|did not|don'?t|do not|won'?t) (answer|pick up|call(ed)? (me )?back|return(ed)? (my )?(call|calls|message|messages|email|emails)|reply|replied|respond|responded|get back to me)|(couldn'?t|could not|can'?t|cannot|unable to) (get through|reach (them|anyone|the clinic|the office)|book|get an appointment|get hold of)|phone (just )?rings|rings? (out|forever)|straight to voicemail|voicemail (is )?full|no (response|reply) (to|on|from)|left (several|many|multiple|\d+) (messages|voicemails)|still waiting (for|on) (a |my )?(quote|call|reply|response|appointment)|(waited|waiting) (weeks|days|ages) (for|to get) (a |an |my )?(quote|reply|response|call|appointment)|double[- ]booked|lost my (booking|appointment)|booking (was )?(mixed up|messed up|lost)|appointment (was )?(cancelled|changed) without|hard to (book|reach|get hold of)|impossible to (book|reach|get through)|poor communication|terrible communication|no follow[- ]?up)\b/i;

/** Read one sentence of a business's website. */
export function websiteSignal(text: string): SignalHit | null {
  const g = GROWTH.exec(text);
  if (g) return { kind: 'growth', matched: g[0], reason: `The business's own website announces growth or change ("${g[0]}").` };
  const t = TECHNOLOGY.exec(text);
  if (t) return { kind: 'technology', matched: t[0], reason: `The business is investing in its systems ("${t[0]}"): a sign it spends on technology.` };
  return null;
}

/** Read one customer review. */
export function reviewProblem(text: string): SignalHit | null {
  const m = REVIEW_PROBLEM.exec(text);
  return m ? { kind: 'problem', matched: m[0], reason: `A customer review describes a problem PAL solves ("${m[0]}"). Supporting evidence only: never enough alone.` } : null;
}

/** Split page text into readable sentences (short ones dropped). */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\s*[\n•|]\s*/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 25 && s.length <= 400);
}

/** Visible text of an HTML page. */
export function pageText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, ' ');
}

export interface SiteFacts {
  online_booking: boolean;
  live_chat: boolean;
  whatsapp_link: boolean;
  enquiry_form: boolean;
  booking_tools: string[];
}

const BOOKING_TOOLS: Array<[RegExp, string]> = [
  [/calendly\.com/i, 'Calendly'],
  [/setmore\.com/i, 'Setmore'],
  [/booksy\.com/i, 'Booksy'],
  [/fresha\.com/i, 'Fresha'],
  [/acuityscheduling\.com|squarespacescheduling/i, 'Acuity'],
  [/dentally\.(co|com)/i, 'Dentally'],
  [/nexhealth\.com/i, 'NexHealth'],
  [/zocdoc\.com/i, 'Zocdoc'],
  [/localmed\.com/i, 'LocalMed'],
  [/getjobber\.com|clienthub/i, 'Jobber'],
  [/housecallpro\.com/i, 'Housecall Pro'],
  [/servicetitan\.com/i, 'ServiceTitan'],
  [/simplybook\.(me|it)/i, 'SimplyBook'],
  [/square\.site\/book|squareup\.com\/appointments/i, 'Square Appointments'],
];
const CHAT_TOOLS = /tawk\.to|intercom|crisp\.chat|tidio|livechat|drift\.com|zendesk.*widget|hubspot.*conversations|freshchat|olark/i;

/** What a homepage shows about how customers reach and book the business. */
export function siteFacts(html: string): SiteFacts {
  const tools = BOOKING_TOOLS.filter(([re]) => re.test(html)).map(([, n]) => n);
  return {
    online_booking: tools.length > 0 || /\b(book (an appointment )?online|online booking|book now|request an appointment online)\b/i.test(pageText(html)),
    live_chat: CHAT_TOOLS.test(html),
    whatsapp_link: /wa\.me\/|api\.whatsapp\.com\/send|whatsapp:\/\/send/i.test(html),
    enquiry_form: /<form\b[\s\S]{0,4000}?(type=["']?email|name=["']?(email|phone|message))/i.test(html),
    booking_tools: tools,
  };
}

/** Links on a page that may hold news, branches or careers: same site only. */
export function newsLinks(html: string, base: string, max = 4): string[] {
  const out: string[] = [];
  let origin = '';
  try {
    origin = new URL(base).origin;
  } catch {
    return out;
  }
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (u.origin !== origin) continue;
    if (!/\b(news|blog|updates?|announcements?|press|media|locations?|branches|clinics|offices|about|careers|jobs|vacancies)\b/i.test(u.pathname)) continue;
    const s = `${u.origin}${u.pathname}`;
    if (!out.includes(s) && s !== base.replace(/\/$/, '') && s !== base) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
