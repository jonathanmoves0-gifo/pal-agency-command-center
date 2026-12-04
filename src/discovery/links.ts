/**
 * Understands the links Jonathan pastes or connectors return: which platform,
 * whether it is a profile or a single post, and the identity keys used to
 * spot the same business twice (v4.4: merge only on domain or officially
 * linked accounts, never on name alone).
 */

export type LinkPlatform =
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'linkedin'
  | 'reddit'
  | 'youtube'
  | 'x'
  | 'maps'
  | 'website';

export interface ParsedLink {
  url: string;
  platform: LinkPlatform;
  kind: 'profile' | 'post' | 'website';
  /** Account handle when the link reveals it (lower-case, no @). */
  handle?: string;
  /** Profile URL for the account, when known. */
  profileUrl?: string;
  /** Normalised domain for ordinary websites. */
  domain?: string;
  /** Keys that identify the business, e.g. "domain:clinic.ug", "instagram:clinic". */
  identityKeys: string[];
}

const SOCIAL_HOSTS: Record<string, LinkPlatform> = {
  'instagram.com': 'instagram',
  'facebook.com': 'facebook',
  'fb.com': 'facebook',
  'tiktok.com': 'tiktok',
  'linkedin.com': 'linkedin',
  'reddit.com': 'reddit',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'x.com': 'x',
  'twitter.com': 'x',
};

/** Paths on a social site that are not account handles. */
const RESERVED: Record<string, Set<string>> = {
  instagram: new Set(['p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'tv', 'direct']),
  facebook: new Set(['sharer', 'share', 'groups', 'events', 'watch', 'marketplace', 'photo', 'photo.php', 'story.php', 'permalink.php', 'login', 'ads']),
  x: new Set(['i', 'home', 'search', 'explore', 'intent', 'share', 'hashtag', 'settings']),
  youtube: new Set(['watch', 'shorts', 'results', 'playlist', 'feed', 'embed']),
};

export function normaliseDomain(host: string): string {
  return host.trim().toLowerCase().replace(/^www\./, '').replace(/^m\./, '').replace(/\.$/, '');
}

function socialPlatform(host: string): LinkPlatform | null {
  const h = normaliseDomain(host);
  for (const [domain, platform] of Object.entries(SOCIAL_HOSTS)) {
    if (h === domain || h.endsWith(`.${domain}`)) return platform;
  }
  return null;
}

function isMapsUrl(u: URL): boolean {
  const h = normaliseDomain(u.hostname);
  return h === 'maps.app.goo.gl' || h.startsWith('maps.google.') || (/^google\.[a-z.]+$/.test(h) && u.pathname.startsWith('/maps'));
}

function cleanHandle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const h = decodeURIComponent(raw).replace(/^@/, '').trim().toLowerCase();
  return /^[a-z0-9._-]{1,100}$/.test(h) ? h : undefined;
}

/** Parse a pasted link. Throws on anything that is not a public http(s) URL. */
export function parseLink(raw: string): ParsedLink {
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw new Error('That does not look like a link.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web links can be added.');
  if (!u.hostname.includes('.')) throw new Error('That does not look like a public link.');
  u.hash = '';
  const url = u.toString();

  if (isMapsUrl(u)) {
    // A Google place ID is Google's own identifier for one business listing,
    // so it can identify the business. Names in maps URLs never do.
    const placeId = u.searchParams.get('query_place_id') ?? '';
    const keys = /^[A-Za-z0-9_-]{10,200}$/.test(placeId) ? [`maps:${placeId}`] : [];
    return { url, platform: 'maps', kind: 'post', identityKeys: keys };
  }

  const platform = socialPlatform(u.hostname);
  if (!platform) {
    const domain = normaliseDomain(u.hostname);
    return { url, platform: 'website', kind: 'website', domain, identityKeys: [`domain:${domain}`] };
  }

  const parts = u.pathname.split('/').filter(Boolean);
  const first = parts[0]?.toLowerCase();
  let handle: string | undefined;
  let profileUrl: string | undefined;
  let kind: ParsedLink['kind'] = 'post';

  switch (platform) {
    case 'instagram':
      if (first && !RESERVED.instagram.has(first)) {
        handle = cleanHandle(parts[0]);
        kind = parts.length === 1 ? 'profile' : 'post';
        if (handle) profileUrl = `https://www.instagram.com/${handle}/`;
      }
      break;
    case 'facebook':
      if (first === 'profile.php' && u.searchParams.get('id')) {
        handle = cleanHandle(`id${u.searchParams.get('id')}`);
        kind = 'profile';
        profileUrl = `https://www.facebook.com/profile.php?id=${u.searchParams.get('id')}`;
      } else if (first && !RESERVED.facebook.has(first)) {
        handle = cleanHandle(parts[0]);
        kind = parts.length === 1 ? 'profile' : 'post';
        if (handle) profileUrl = `https://www.facebook.com/${handle}`;
      }
      break;
    case 'tiktok':
      if (first?.startsWith('@')) {
        handle = cleanHandle(parts[0]);
        kind = parts.length === 1 ? 'profile' : 'post';
        if (handle) profileUrl = `https://www.tiktok.com/@${handle}`;
      }
      break;
    case 'linkedin':
      if ((first === 'company' || first === 'in' || first === 'school') && parts[1]) {
        handle = cleanHandle(`${first === 'in' ? 'in-' : ''}${parts[1]}`);
        kind = parts.length === 2 ? 'profile' : 'post';
        profileUrl = `https://www.linkedin.com/${first}/${parts[1].toLowerCase()}/`;
      }
      break;
    case 'youtube':
      if (first?.startsWith('@')) {
        handle = cleanHandle(parts[0]);
        kind = parts.length === 1 ? 'profile' : 'post';
        if (handle) profileUrl = `https://www.youtube.com/@${handle}`;
      } else if ((first === 'channel' || first === 'c' || first === 'user') && parts[1]) {
        handle = cleanHandle(parts[1]);
        kind = 'profile';
        profileUrl = `https://www.youtube.com/${first}/${parts[1]}`;
      }
      break;
    case 'x':
      if (first && !RESERVED.x.has(first)) {
        handle = cleanHandle(parts[0]);
        kind = parts.length === 1 ? 'profile' : 'post';
        if (handle) profileUrl = `https://x.com/${handle}`;
      }
      break;
    case 'reddit':
      if ((first === 'user' || first === 'u') && parts[1]) {
        handle = cleanHandle(parts[1]);
        kind = parts.length === 2 ? 'profile' : 'post';
        if (handle) profileUrl = `https://www.reddit.com/user/${handle}/`;
      }
      break;
  }

  return {
    url,
    platform,
    kind,
    handle,
    profileUrl,
    identityKeys: handle ? [`${platform}:${handle}`] : [],
  };
}

/** Identity keys from several links, de-duplicated. */
export function identityKeysFor(links: string[]): string[] {
  const keys = new Set<string>();
  for (const l of links) {
    if (!l?.trim()) continue;
    for (const k of parseLink(l).identityKeys) keys.add(k);
  }
  return [...keys];
}
