/**
 * Opportunity freshness (Audit & Plan v5.0, section 6). Freshness is a gate,
 * not just a score: a signal with an unknown date, or one past its window,
 * cannot enter the active queue whatever it scores.
 *
 * Dates are only as good as their source. A date read from the page itself,
 * decoded from the post's own ID, or entered by Jonathan after opening the
 * post is proof. A date from the search engine or the search snippet is a
 * hint: good enough to sort the review list, never enough for outreach.
 *
 * Pure functions: no database, no network (the page fetch lives in recheck).
 */
import type { IntentClass } from './intent';

export type SignalKind = 'buyer' | 'problem' | 'growth' | 'tender';
export type FreshBand = 'hot' | 'warm' | 'cooling' | 'old' | 'expired' | 'unknown';
export type DateSource = 'page' | 'url_id' | 'founder' | 'search' | 'snippet';

export const DATE_SOURCES: DateSource[] = ['page', 'url_id', 'founder', 'search', 'snippet'];
/** Sources that prove a date. The others only hint at it. */
export const PROOF_SOURCES: DateSource[] = ['page', 'url_id', 'founder'];

export const BAND_LABEL: Record<FreshBand, string> = {
  hot: 'Hot',
  warm: 'Warm',
  cooling: 'Cooling',
  old: 'Old',
  expired: 'Expired',
  unknown: 'Date unknown',
};

/** Sort order: freshest first, unknown before old, expired last. */
export const BAND_RANK: Record<FreshBand, number> = { hot: 0, warm: 1, cooling: 2, unknown: 3, old: 4, expired: 5 };

const DAY = 86_400_000;

/** Upper edge (days, inclusive) of each band per kind of signal; past the last = expired. */
const WINDOWS: Record<Exclude<SignalKind, 'tender'>, Array<[FreshBand, number]>> = {
  // Direct requests go stale fast: someone is usually chosen within days.
  buyer: [['hot', 3], ['warm', 7], ['cooling', 14], ['old', 30]],
  problem: [['hot', 7], ['warm', 14], ['old', 30]],
  // Growth and change stay relevant longer.
  growth: [['hot', 14], ['warm', 30], ['cooling', 60]],
};

export function kindOf(cls: IntentClass, procurement = false): SignalKind {
  if (procurement) return 'tender';
  if (cls === 'C') return 'problem';
  if (cls === 'D') return 'growth';
  return 'buyer';
}

export interface FreshnessInput {
  kind: SignalKind;
  /** Publication date of the signal. */
  published: Date | null;
  dateSource?: DateSource | null;
  /** A newer update or buyer activity restarts the clock (renewal). */
  lastUpdate?: Date | null;
  lastBuyerActivity?: Date | null;
  /** Tender closing date. */
  deadline?: Date | null;
  /** Found closed, filled or completed on recheck. */
  closed?: boolean;
  now: Date;
}

export interface Freshness {
  band: FreshBand;
  label: string;
  /** Days since the most recent dated activity; null when unknown. */
  age_days: number | null;
  /** Hot or warm, or cooling/old/tender with a proven open status: may enter the active queue. */
  active: boolean;
  /** The date comes from the page, the post ID or Jonathan, not only from search. */
  proven: boolean;
  /** When this signal leaves its last window (null when the date is unknown). */
  expires: Date | null;
  reason: string;
}

const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function freshness(input: FreshnessInput): Freshness {
  const proven = Boolean(input.dateSource && PROOF_SOURCES.includes(input.dateSource));
  const out = (band: FreshBand, age: number | null, expires: Date | null, reason: string): Freshness => ({
    band,
    label: BAND_LABEL[band],
    age_days: age,
    active: band === 'hot' || band === 'warm',
    proven,
    expires,
    reason,
  });

  if (input.closed) return out('expired', null, null, 'Found closed, filled or completed when rechecked.');

  if (input.kind === 'tender' && input.deadline) {
    const left = Math.floor((input.deadline.getTime() - input.now.getTime()) / DAY);
    if (left < 0) return out('expired', null, input.deadline, `Tender closed on ${fmt(input.deadline)}.`);
    if (left <= 7) return out('warm', null, input.deadline, `Tender closes in ${left} day${left === 1 ? '' : 's'} (${fmt(input.deadline)}).`);
    return out('hot', null, input.deadline, `Tender open until ${fmt(input.deadline)}.`);
  }

  const dates = [input.published, input.lastUpdate, input.lastBuyerActivity].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
  if (!dates.length) return out('unknown', null, null, 'Post date unknown. Open the post and record the date it was posted.');
  const latest = new Date(Math.max(...dates.map((d) => d.getTime())));
  const renewed = input.published && latest.getTime() > input.published.getTime();
  const age = Math.max(0, Math.floor((input.now.getTime() - latest.getTime()) / DAY));
  const windows = WINDOWS[input.kind === 'tender' ? 'growth' : input.kind];
  const last = windows[windows.length - 1][1];
  const expires = new Date(latest.getTime() + (last + 1) * DAY);
  const when = `${renewed ? 'Last activity' : 'Posted'} ${age} day${age === 1 ? '' : 's'} ago (${fmt(latest)})`;
  const hint = proven ? '' : ' Date from search only: confirm it on the post.';
  for (const [band, upTo] of windows) {
    if (age <= upTo) return out(band, age, expires, `${when}.${hint}`);
  }
  return out('expired', age, expires, `${when}: past the ${last}-day window.${hint}`);
}

/* ------------------------------------------------------------------------ */
/* Reading dates                                                             */
/* ------------------------------------------------------------------------ */

/**
 * Dates encoded in a post's own ID, which cannot be faked by the page:
 * LinkedIn activity/share IDs carry a millisecond timestamp in their first
 * 41 bits; TikTok video IDs carry Unix seconds in their top 32 bits.
 */
export function dateFromUrl(url: string): Date | null {
  try {
    const li = /linkedin\.com\/.*?(?:activity|share|ugcPost)[-:](\d{18,20})/i.exec(url);
    if (li) {
      const bits = BigInt(li[1]).toString(2);
      if (bits.length < 41) return null;
      return sane(new Date(Number(BigInt('0b' + bits.slice(0, 41)))));
    }
    const tt = /tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d{18,20})/i.exec(url);
    if (tt) return sane(new Date(Number(BigInt(tt[1]) >> 32n) * 1000));
  } catch {
    return null;
  }
  return null;
}

/** A date between 2004 and tomorrow; anything else is a misread. */
function sane(d: Date | null, now = new Date()): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  if (d.getUTCFullYear() < 2004 || d.getTime() > now.getTime() + DAY) return null;
  return d;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

/** Parse one written date: "3 days ago", "2w", "Nov 20, 2026", "20 November 2026", "2026-11-20". */
export function parseWrittenDate(text: string, now: Date): Date | null {
  const t = text.trim().toLowerCase();
  const rel = /^(\d{1,3})\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|mo)\b(?:\s+ago)?/.exec(t);
  if (rel) {
    const n = Number(rel[1]);
    const u = rel[2];
    const ms = /^(minutes?|mins?|m)$/.test(u) ? 60_000 : /^h/.test(u) ? 3_600_000 : /^d/.test(u) ? DAY : /^w/.test(u) ? 7 * DAY : 30 * DAY;
    return sane(new Date(now.getTime() - n * ms), now);
  }
  if (/^(yesterday)\b/.test(t)) return sane(new Date(now.getTime() - DAY), now);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return sane(new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3])), now);
  const mdy = new RegExp(`^${MONTH_RE}\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`).exec(t);
  if (mdy) return sane(new Date(Date.UTC(+mdy[3], MONTHS.indexOf(mdy[1].slice(0, 3)), +mdy[2])), now);
  const dmy = new RegExp(`^(\\d{1,2})\\s+${MONTH_RE}\\.?,?\\s+(\\d{4})`).exec(t);
  if (dmy) return sane(new Date(Date.UTC(+dmy[3], MONTHS.indexOf(dmy[2].slice(0, 3)), +dmy[1])), now);
  return null;
}

/** Google often starts a snippet with the date: "3 days ago — …" or "Nov 20, 2026 — …". */
export function dateFromSnippet(snippet: string, now: Date): Date | null {
  const body = snippet.includes(' — ') ? snippet.slice(snippet.indexOf(' — ') + 3) : snippet;
  const head = /^(.{3,24}?)\s+[—–-]\s+/.exec(body);
  return head ? parseWrittenDate(head[1], now) : null;
}

export interface PageDates {
  published: Date | null;
  modified: Date | null;
}

/**
 * Dates a page states about itself: Open Graph / article meta tags, schema.org
 * JSON-LD and microdata, and <time datetime>. The earliest "published" and
 * the latest "modified" win.
 */
export function datesFromHtml(html: string, now = new Date()): PageDates {
  const pub: Date[] = [];
  const mod: Date[] = [];
  const add = (list: Date[], v: string | undefined) => {
    if (!v) return;
    const d = sane(new Date(v.trim()), now);
    if (d) list.push(d);
  };
  const head = html.slice(0, 400_000);
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    const val = /content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (/^(article:published_time|og:published_time|datepublished|publishdate|pubdate|date|dc\.date|dc\.date\.issued|uploaddate|datecreated)$/.test(key)) add(pub, val);
    if (/^(article:modified_time|og:updated_time|datemodified|last-modified)$/.test(key)) add(mod, val);
  }
  for (const m of head.matchAll(/"(datePublished|uploadDate|dateCreated|dateModified)"\s*:\s*"([^"]+)"/g)) add(m[1] === 'dateModified' ? mod : pub, m[2]);
  for (const m of head.matchAll(/<time\b[^>]*datetime\s*=\s*["']([^"']+)["']/gi)) add(pub, m[1]);
  return {
    published: pub.length ? new Date(Math.min(...pub.map((d) => d.getTime()))) : null,
    modified: mod.length ? new Date(Math.max(...mod.map((d) => d.getTime()))) : null,
  };
}

/** Wording that says the request is over: provider found, role filled, tender closed. */
const CLOSED_WORDS =
  /\b(found (someone|a developer|a designer|an agency|the right)|(position|role|project) (has been )?(filled|closed|awarded)|no longer (looking|accepting|available)|(applications|submissions|bids) (are )?(now )?closed|this (tender|rfp|bid|opportunity) (has )?(closed|expired)|deadline (has )?passed|thanks everyone,? (we|i)('| ha)?ve (found|hired|chosen|sorted)|\[closed\]|【closed】|closed】)/i;

export function closedWording(text: string): string | null {
  return CLOSED_WORDS.exec(text)?.[0] ?? null;
}
