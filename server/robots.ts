/**
 * Honest-crawler support: PAL's identity and robots.txt handling (RFC 9309).
 *
 * PAL identifies itself with its own user agent and obeys each site's
 * robots.txt. Pure parsing/matching lives here so it can be unit tested
 * without the network.
 */

export const PAL_BOT_TOKEN = 'PALBot';

const CONTACT_URL = process.env.PAL_CRAWLER_CONTACT_URL || 'https://palagentic.com/bot';

/** Honest user agent: product token, version and a page explaining the bot. */
export const PAL_USER_AGENT = `${PAL_BOT_TOKEN}/1.0 (+${CONTACT_URL})`;

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsPolicy {
  /** true = everything allowed (no robots.txt, or 4xx). */
  allowAll?: boolean;
  /** true = everything disallowed (robots.txt unreachable / 5xx). */
  disallowAll?: boolean;
  rules: RobotsRule[];
}

/**
 * Parse robots.txt and keep only the rules that apply to `botToken`:
 * the most specific matching user-agent group, else the `*` group.
 */
export function parseRobotsTxt(text: string, botToken = PAL_BOT_TOKEN): RobotsPolicy {
  const token = botToken.toLowerCase();
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' || key === 'disallow') {
      // An empty Disallow means "allow everything"; it adds no rule.
      if (!value) continue;
      current.rules.push({ allow: key === 'allow', pattern: value });
    }
  }

  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && token.startsWith(a)));
  const chosen = specific.length > 0 ? specific : groups.filter((g) => g.agents.includes('*'));
  return { rules: chosen.flatMap((g) => g.rules) };
}

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Longest matching rule wins; on a tie, Allow wins. No match = allowed. */
export function isPathAllowed(policy: RobotsPolicy, pathWithQuery: string): boolean {
  if (policy.disallowAll) return false;
  if (policy.allowAll) return true;
  let best: RobotsRule | null = null;
  for (const rule of policy.rules) {
    if (!patternToRegExp(rule.pattern).test(pathWithQuery)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/** Map a robots.txt fetch result to a policy, per RFC 9309 section 2.3.1. */
export function policyFromFetch(status: number | null, body: string): RobotsPolicy {
  if (status === null || status >= 500) return { disallowAll: true, rules: [] };
  if (status >= 400) return { allowAll: true, rules: [] };
  if (status >= 200 && status < 300) return parseRobotsTxt(body);
  return { disallowAll: true, rules: [] };
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 10 * 60 * 1000;
const robotsCache = new Map<string, { policy: RobotsPolicy; expires: number }>();

/**
 * Is PAL allowed to fetch this URL? Fetches and caches robots.txt per origin
 * (24 h). `fetchRobots` is injected so the crawler can reuse its own safe,
 * bounded fetch and so tests can stub the network.
 */
export async function isAllowedByRobots(
  url: URL,
  fetchRobots: (robotsUrl: string) => Promise<{ status: number; text: string }>
): Promise<boolean> {
  if (url.pathname === '/robots.txt') return true;
  const origin = url.origin;
  const now = Date.now();
  let cached = robotsCache.get(origin);
  if (!cached || cached.expires < now) {
    let policy: RobotsPolicy;
    try {
      const res = await fetchRobots(`${origin}/robots.txt`);
      policy = policyFromFetch(res.status, res.text);
    } catch {
      policy = policyFromFetch(null, '');
    }
    // A failed fetch is retried sooner, so one timeout does not block a site all day.
    const ttl = policy.disallowAll ? FAILURE_TTL_MS : CACHE_TTL_MS;
    cached = { policy, expires: now + ttl };
    robotsCache.set(origin, cached);
  }
  return isPathAllowed(cached.policy, `${url.pathname}${url.search}`);
}

export function clearRobotsCache(): void {
  robotsCache.clear();
}
