/**
 * Bring one discovered business into PAL (v4.4 Phase 2).
 *
 * Used by founder capture (Jonathan pastes a public link he saw) and by
 * every automatic connector. Each call stores:
 * - the business, or finds the one already in PAL by domain or linked
 *   account (never by name alone),
 * - its social profiles,
 * - one evidence record: source URL, platform, observed date, excerpt.
 */
import { randomUUID } from 'crypto';
import { getCountryProfile, getIndustryProfile } from '../../src/config/profiles';
import { parseLink, type ParsedLink } from '../../src/discovery/links';
import { createRecord, getDb, updateRecord } from '../firestore/db';

export interface CaptureInput {
  /** The link where the signal was seen (post, profile or website). */
  link: string;
  business_name: string;
  /** Website and/or profile links of the business, to identify it. */
  extra_links?: string[];
  country: string;
  niche: string;
  /** What was seen there, in plain words or quoted. */
  what_you_saw: string;
  published_date?: string;
}

export interface CaptureResult {
  business_id: string;
  business_name: string;
  is_new_business: boolean;
  evidence_id: string;
  /** Other businesses with the same name but no shared link: check by hand. */
  possible_duplicates: Array<{ id: string; name: string }>;
}

export class CaptureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaptureError';
  }
}

export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function profileId(p: ParsedLink): string {
  return `${p.platform}_${p.handle}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 128);
}

/** Validate and normalise the input; throws CaptureError with a plain message. */
export function prepareCapture(input: CaptureInput) {
  const name = String(input.business_name ?? '').trim();
  if (!name) throw new CaptureError('Add the business name.');
  if (name.length > 160) throw new CaptureError('The business name is too long.');

  const seen = String(input.what_you_saw ?? '').trim();
  if (!seen) throw new CaptureError('Say what you saw at the link, for example "Hiring a receptionist".');
  if (seen.length > 1000) throw new CaptureError('Keep "what you saw" under 1,000 characters.');

  const country = getCountryProfile(String(input.country ?? ''));
  if (!country?.active) throw new CaptureError('Pick one of PAL\'s active countries.');
  const industry = getIndustryProfile(String(input.niche ?? ''));
  if (!industry?.active) throw new CaptureError('Pick one of PAL\'s active niches.');

  let source: ParsedLink;
  const extras: ParsedLink[] = [];
  try {
    source = parseLink(String(input.link ?? ''));
    for (const l of input.extra_links ?? []) if (l?.trim()) extras.push(parseLink(l));
  } catch (err) {
    throw new CaptureError(err instanceof Error ? err.message : 'One of the links is not valid.');
  }

  const all = [source, ...extras];
  const identityKeys = [...new Set(all.flatMap((p) => p.identityKeys))].slice(0, 20);
  if (identityKeys.length === 0) {
    throw new CaptureError(
      'PAL cannot tell which business this link belongs to. Add the business\'s website or its profile link.'
    );
  }

  let published: Date | undefined;
  if (input.published_date) {
    published = new Date(input.published_date);
    if (Number.isNaN(published.getTime())) throw new CaptureError('The published date is not a valid date.');
  }

  return {
    name,
    seen,
    country: country.code,
    niche: industry.code,
    source,
    all,
    identityKeys,
    domain: all.find((p) => p.domain)?.domain ?? '',
    profileLinks: [...new Set(all.map((p) => p.profileUrl).filter((u): u is string => Boolean(u)))].slice(0, 10),
    published,
  };
}

export async function captureBusiness(
  input: CaptureInput,
  opts: { actor: string; source?: string; now?: Date }
): Promise<CaptureResult> {
  const p = prepareCapture(input);
  const now = opts.now ?? new Date();
  const db = await getDb();

  // 1. Same business already in PAL? Match on domain or linked account only.
  const matches = await db.collection('businesses').where('identity_keys', 'array-contains-any', p.identityKeys).limit(5).get();
  let businessId: string;
  let businessName = p.name;
  let isNew = false;

  if (!matches.empty) {
    const existing = matches.docs[0];
    businessId = existing.id;
    businessName = String(existing.get('name'));
    const knownKeys: string[] = existing.get('identity_keys') ?? [];
    const knownLinks: string[] = existing.get('canonical_social_links') ?? [];
    const newKeys = p.identityKeys.filter((k) => !knownKeys.includes(k));
    const newLinks = p.profileLinks.filter((l) => !knownLinks.includes(l));
    if (newKeys.length || newLinks.length || (!existing.get('normalised_domain') && p.domain)) {
      await updateRecord(
        'businesses',
        businessId,
        {
          identity_keys: [...knownKeys, ...newKeys].slice(0, 20),
          canonical_social_links: [...knownLinks, ...newLinks].slice(0, 10),
          ...(existing.get('normalised_domain') ? {} : p.domain ? { normalised_domain: p.domain } : {}),
        },
        { actor: opts.actor, now }
      );
    }
  } else {
    businessId = newId('biz');
    isNew = true;
    await createRecord(
      'businesses',
      businessId,
      {
        status: 'new',
        name: p.name,
        name_key: nameKey(p.name),
        normalised_domain: p.domain,
        country: p.country,
        niche: p.niche,
        identity_status: 'unverified',
        canonical_social_links: p.profileLinks,
        identity_keys: p.identityKeys,
        source: opts.source ?? 'founder_capture',
      },
      { now }
    );
  }

  // 2. Social profiles (one per platform account; skip ones already stored).
  for (const link of p.all) {
    if (!link.handle || !link.profileUrl) continue;
    try {
      await createRecord(
        'social_profiles',
        profileId(link),
        {
          status: 'active',
          business_id: businessId,
          platform: link.platform,
          url: link.profileUrl,
          how_linked: 'manual',
        },
        { now }
      );
    } catch (err) {
      if (!/already exists|ALREADY_EXISTS/i.test(err instanceof Error ? err.message : String(err))) throw err;
    }
  }

  // 3. The evidence itself.
  const evidenceId = newId('ev');
  await createRecord(
    'evidence_records',
    evidenceId,
    {
      status: 'new',
      business_id: businessId,
      source_url: p.source.url,
      platform: p.source.platform,
      ...(p.published ? { published_date: p.published } : {}),
      observed_date: now,
      excerpt: p.seen,
      kind: 'observed',
    },
    { now }
  );

  // 4. Same name, different links: flag for a human, never merge.
  const sameName = await db.collection('businesses').where('name_key', '==', nameKey(p.name)).limit(5).get();
  const possible = sameName.docs
    .filter((d) => d.id !== businessId)
    .map((d) => ({ id: d.id, name: String(d.get('name')) }));

  return {
    business_id: businessId,
    business_name: businessName,
    is_new_business: isNew,
    evidence_id: evidenceId,
    possible_duplicates: possible,
  };
}

/** Most recently added businesses, with their latest evidence, for the app. */
export async function recentBusinesses(limit = 20) {
  const db = await getDb();
  const snap = await db.collection('businesses').orderBy('created', 'desc').limit(limit).get();
  return Promise.all(
    snap.docs.map(async (d) => {
      const ev = await db
        .collection('evidence_records')
        .where('business_id', '==', d.id)
        .orderBy('observed_date', 'desc')
        .limit(1)
        .get();
      const latest = ev.docs[0];
      const created = d.get('created');
      return {
        id: d.id,
        name: String(d.get('name')),
        country: String(d.get('country')),
        niche: String(d.get('niche')),
        identity_status: String(d.get('identity_status')),
        domain: String(d.get('normalised_domain') ?? ''),
        status: String(d.get('status') ?? ''),
        created: created?.toDate ? created.toDate().toISOString() : String(created),
        latest_evidence: latest
          ? {
              source_url: String(latest.get('source_url')),
              platform: String(latest.get('platform')),
              excerpt: String(latest.get('excerpt')),
              observed_date: latest.get('observed_date')?.toDate?.().toISOString() ?? null,
            }
          : null,
      };
    })
  );
}
