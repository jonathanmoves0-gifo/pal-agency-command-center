/**
 * Apollo company lookup (v4.4: Apollo free plan, 75 credits/month,
 * "optional decision-maker lookup").
 *
 * The free plan's API allows Organization Enrichment only: company facts by
 * website domain. People search and person lookup need a paid plan, so PAL
 * does not call them. Apollo is third-party data, so its links are stored as
 * an "indication" evidence record for Jonathan to check, and never used to
 * merge businesses (v4.4: merge only on domain or officially linked accounts).
 */
import { randomUUID } from 'crypto';
import { budgetGuard as defaultGuard, type BudgetGuard } from '../budgetGuard';
import { createRecord, getRecord } from '../firestore/db';
import { CaptureError } from '../discovery/capture';

const API = 'https://api.apollo.io/api/v1';

export interface ApolloOrganization {
  id?: string;
  name?: string;
  website_url?: string;
  linkedin_url?: string;
  facebook_url?: string;
  twitter_url?: string;
  phone?: string;
  primary_phone?: { number?: string };
  raw_address?: string;
  city?: string;
  country?: string;
  industry?: string;
  estimated_num_employees?: number;
  founded_year?: number;
  short_description?: string;
}

export class ApolloClient {
  constructor(
    private apiKey = process.env.APOLLO_API_KEY?.trim() ?? '',
    private fetchImpl: typeof fetch = fetch,
    private guard: Pick<BudgetGuard, 'charge'> = defaultGuard
  ) {}

  get active(): boolean {
    return Boolean(this.apiKey);
  }

  /** Company facts for a domain, or null when Apollo has none. Uses Apollo credits. */
  async enrichOrganization(domain: string): Promise<ApolloOrganization | null> {
    if (!this.apiKey) throw new Error('Apollo is not switched on: APOLLO_API_KEY is missing.');
    // Apollo credits are not dollars; the call is logged at $0 so it shows in the usage record.
    await this.guard.charge({ provider: 'apollo', model: 'organizations/enrich', purpose: `company lookup ${domain}`, costUsd: 0 });
    const res = await this.fetchImpl(`${API}/organizations/enrich?domain=${encodeURIComponent(domain)}`, {
      headers: { 'X-Api-Key': this.apiKey, 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as { organization?: ApolloOrganization; error?: string };
    if (!res.ok) throw new Error(`Apollo lookup failed (${res.status}). ${body.error ?? ''}`.trim());
    return body.organization && body.organization.name ? body.organization : null;
  }
}

/** Plain-English summary of what Apollo knows, for the evidence record. */
export function summarise(org: ApolloOrganization): string {
  const phone = org.primary_phone?.number || org.phone;
  const parts = [
    `Apollo company data for ${org.name}`,
    org.industry && `industry: ${org.industry}`,
    org.estimated_num_employees !== undefined && `about ${org.estimated_num_employees} staff`,
    org.founded_year && `founded ${org.founded_year}`,
    phone && `phone: ${phone}`,
    (org.raw_address || org.city) && `address: ${org.raw_address || [org.city, org.country].filter(Boolean).join(', ')}`,
    org.linkedin_url && `LinkedIn: ${org.linkedin_url}`,
    org.facebook_url && `Facebook: ${org.facebook_url}`,
    org.twitter_url && `X: ${org.twitter_url}`,
  ].filter(Boolean);
  return `${parts.join('; ')}. Third-party data: check before relying on it.`.slice(0, 1000);
}

export interface LookupResult {
  found: boolean;
  summary: string;
  evidence_id?: string;
}

/** Look up a saved business on Apollo by its website and store the result as evidence. */
export async function lookupBusinessOnApollo(
  businessId: string,
  opts: { client?: ApolloClient; now?: Date } = {}
): Promise<LookupResult> {
  const biz = await getRecord('businesses', businessId);
  if (!biz) throw new CaptureError('That business is not in PAL.');
  const domain = String(biz.normalised_domain ?? '');
  if (!domain) {
    throw new CaptureError('Apollo looks companies up by website. Add this business\'s website first (save a lead with its website link).');
  }
  const client = opts.client ?? new ApolloClient();
  const org = await client.enrichOrganization(domain);
  if (!org) return { found: false, summary: `Apollo has no company data for ${domain}.` };

  const summary = summarise(org);
  const now = opts.now ?? new Date();
  const evidenceId = `ev_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await createRecord(
    'evidence_records',
    evidenceId,
    {
      status: 'new',
      business_id: businessId,
      source_url: org.website_url && /^https?:\/\//.test(org.website_url) ? org.website_url : `https://${domain}`,
      platform: 'apollo',
      observed_date: now,
      excerpt: summary,
      kind: 'indication',
    },
    { now }
  );
  return { found: true, summary, evidence_id: evidenceId };
}
