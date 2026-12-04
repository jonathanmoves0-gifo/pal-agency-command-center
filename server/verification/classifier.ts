/**
 * Evidence classifier (v4.4 Phase 3). Reads what was seen (an evidence
 * excerpt) and decides which kind of signal it is, if any. Rule-based on
 * purpose: free, instant and explainable, so cheap stages filter leads
 * before any paid AI runs (v4.4: "expensive AI work runs only after the
 * cheap stages have filtered a lead").
 *
 * Signal expiry (v4.4): hiring 7 days, complaints 14, social questions 30,
 * ads while active (re-checked after 30 days here).
 */

export type SignalCategory = 'ads' | 'hiring' | 'complaint' | 'site_change' | 'social_question';

export const EXPIRY_DAYS: Record<SignalCategory, number> = {
  hiring: 7,
  complaint: 14,
  social_question: 30,
  ads: 30,
  site_change: 30,
};

interface Rule {
  category: SignalCategory;
  /** Phrases that point to this signal. */
  patterns: RegExp[];
  /** Confidence when a pattern matches. */
  confidence: number;
}

/** Checked in order; the first category with a match wins (pain first). */
const RULES: Rule[] = [
  {
    category: 'complaint',
    confidence: 0.85,
    patterns: [
      /\b(no ?one|nobody) (answers?|picks? up|replie[sd]|responds?)\b/i,
      /\b(couldn'?t|can'?t|cannot|could not) (get through|reach|book|get an appointment)\b/i,
      /\bnever (replied|responded|answered|called back|got back)\b/i,
      /\b(no|didn'?t get a) (reply|response|call back|callback)\b/i,
      /\b(waited|waiting) (for )?(hours|days|weeks)\b/i,
      /\b(terrible|awful|poor|bad|horrible) (service|experience|customer service)\b/i,
      /\b(unanswered|ignored) (calls?|messages?|dms?)\b/i,
      /\b(phone|line) (is )?(always )?(busy|engaged|off)\b/i,
    ],
  },
  {
    category: 'hiring',
    confidence: 0.9,
    patterns: [
      /\b(we('| a)re|are|now) hiring\b/i,
      /\bhiring\b.*\b(receptionist|front ?desk|admin|assistant|secretary|customer service|call handler|booking)/i,
      /\b(vacancy|vacancies|job opening|position available|join our team|apply now)\b/i,
      /\blooking for (a |an )?(receptionist|front ?desk|admin|assistant|secretary)\b/i,
    ],
  },
  {
    category: 'social_question',
    confidence: 0.7,
    patterns: [
      /\b(how (do|can) i (book|make an appointment|reach|contact))\b/i,
      /\b(what are your (prices|rates|opening hours|hours))\b/i,
      /\b(are you open|do you take (bookings|appointments|walk-?ins))\b/i,
      /\b(any good|recommend(ations?)? (for )?(a )?)\b.*\?/i,
      /\b(dm|inbox|message) (me|us) (for|to) (price|book|info)/i,
    ],
  },
  {
    category: 'ads',
    confidence: 0.6,
    patterns: [
      /\b(sponsored|promoted|ad library|advert)\b/i,
      /\b(book (now|today|your)|limited offer|special offer|discount|% off|promo(tion)?)\b/i,
    ],
  },
  {
    category: 'site_change',
    confidence: 0.6,
    patterns: [/\b(new website|website (is )?(down|under construction|coming soon)|site (is )?down)\b/i],
  },
];

export interface Classification {
  category: SignalCategory;
  confidence: number;
  /** The words that matched, quoted back as the reason. */
  matched: string;
}

export function classifyEvidence(excerpt: string): Classification | null {
  const text = excerpt.replace(/\s+/g, ' ');
  for (const rule of RULES) {
    for (const re of rule.patterns) {
      const m = text.match(re);
      if (m) return { category: rule.category, confidence: rule.confidence, matched: m[0].trim().slice(0, 120) };
    }
  }
  return null;
}

/** When a signal stops counting. Dated from when it was published, or else first seen. */
export function expiryDate(category: SignalCategory, publishedOrObserved: Date): Date {
  return new Date(publishedOrObserved.getTime() + EXPIRY_DAYS[category] * 24 * 60 * 60 * 1000);
}

export function isFrontDeskHiring(text: string): boolean {
  return /\b(receptionist|front ?desk|admin|secretary|customer service|call handler|booking)/i.test(text);
}
