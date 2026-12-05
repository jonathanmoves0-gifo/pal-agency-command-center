/**
 * Country and industry profiles (v4.4 Phase 1). The JSON files in /config are
 * versioned in Git; this module validates them so a bad edit fails loudly.
 */
import countryFile from '../../config/country_profiles.json';
import industryFile from '../../config/industry_profiles.json';
import batchFile from '../../config/lead_batch.json';

export const OUTREACH_CHANNELS = ['instagram', 'facebook', 'whatsapp_business', 'linkedin', 'email'] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export const REGIONS = ['africa', 'international'] as const;
export type Region = (typeof REGIONS)[number];

export interface CountryProfile {
  code: string;
  name: string;
  /** Which half of the lead batch this country's leads count towards. */
  region: Region;
  /** Country name and main cities, used to tell which country a post is from. */
  places: string[];
  active: boolean;
  currency: string;
  time_zone: string;
  phone_country_code: string;
  languages: string[];
  permitted_channels: OutreachChannel[];
  privacy: { law: string; outreach_rules: string[] };
}

export interface IndustryProfile {
  code: string;
  name: string;
  active: boolean;
  search_terms: string[];
  pain_signals: string[];
  decision_maker_roles: string[];
  disqualifiers: string[];
}

function isNonEmptyStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.trim().length > 0);
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Returns a list of problems; empty means the profiles are valid. */
export function validateCountryProfiles(countries: unknown[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  countries.forEach((raw, i) => {
    const c = raw as Partial<CountryProfile>;
    const at = `country[${i}]${c?.code ? ` (${c.code})` : ''}`;
    if (typeof c?.code !== 'string' || !/^[A-Z]{2}$/.test(c.code)) errors.push(`${at}: code must be a 2-letter ISO code`);
    else if (seen.has(c.code)) errors.push(`${at}: duplicate code`);
    else seen.add(c.code);
    if (typeof c?.name !== 'string' || !c.name.trim()) errors.push(`${at}: name is required`);
    if (!(REGIONS as readonly string[]).includes(String(c?.region))) errors.push(`${at}: region must be africa or international`);
    if (!isNonEmptyStringArray(c?.places)) errors.push(`${at}: places must list the country name and main cities`);
    if (typeof c?.active !== 'boolean') errors.push(`${at}: active must be true or false`);
    if (typeof c?.currency !== 'string' || !/^[A-Z]{3}$/.test(c.currency)) errors.push(`${at}: currency must be a 3-letter ISO code`);
    if (typeof c?.time_zone !== 'string' || !isValidTimeZone(c.time_zone)) errors.push(`${at}: unknown time_zone`);
    if (typeof c?.phone_country_code !== 'string' || !/^\+\d{1,3}$/.test(c.phone_country_code)) errors.push(`${at}: phone_country_code must look like +256`);
    if (!isNonEmptyStringArray(c?.languages)) errors.push(`${at}: languages must list at least one language`);
    if (!Array.isArray(c?.permitted_channels) || c.permitted_channels.length === 0) {
      errors.push(`${at}: permitted_channels must list at least one channel`);
    } else {
      for (const ch of c.permitted_channels) {
        if (!(OUTREACH_CHANNELS as readonly string[]).includes(ch)) errors.push(`${at}: unknown channel "${ch}"`);
      }
    }
    if (typeof c?.privacy?.law !== 'string' || !c.privacy.law.trim()) errors.push(`${at}: privacy.law is required`);
    if (!isNonEmptyStringArray(c?.privacy?.outreach_rules)) errors.push(`${at}: privacy.outreach_rules must list at least one rule`);
  });
  return errors;
}

export function validateIndustryProfiles(industries: unknown[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  industries.forEach((raw, i) => {
    const p = raw as Partial<IndustryProfile>;
    const at = `industry[${i}]${p?.code ? ` (${p.code})` : ''}`;
    if (typeof p?.code !== 'string' || !/^[a-z][a-z0-9_]*$/.test(p.code)) errors.push(`${at}: code must be lower_snake_case`);
    else if (seen.has(p.code)) errors.push(`${at}: duplicate code`);
    else seen.add(p.code);
    if (typeof p?.name !== 'string' || !p.name.trim()) errors.push(`${at}: name is required`);
    if (typeof p?.active !== 'boolean') errors.push(`${at}: active must be true or false`);
    for (const key of ['search_terms', 'pain_signals', 'decision_maker_roles'] as const) {
      if (!isNonEmptyStringArray(p?.[key])) errors.push(`${at}: ${key} must list at least one entry`);
    }
    if (!Array.isArray(p?.disqualifiers)) errors.push(`${at}: disqualifiers must be a list`);
  });
  return errors;
}

function loadOrThrow<T>(items: unknown[], validate: (x: unknown[]) => string[], label: string): T[] {
  const errors = validate(items);
  if (errors.length > 0) throw new Error(`Invalid ${label}:\n- ${errors.join('\n- ')}`);
  return items as T[];
}

export const COUNTRY_PROFILES = loadOrThrow<CountryProfile>(countryFile.countries, validateCountryProfiles, 'config/country_profiles.json');
export const INDUSTRY_PROFILES = loadOrThrow<IndustryProfile>(industryFile.industries, validateIndustryProfiles, 'config/industry_profiles.json');

export function getCountryProfile(code: string): CountryProfile | undefined {
  const upper = code.trim().toUpperCase();
  const normalized = upper === 'UK' ? 'GB' : upper;
  return COUNTRY_PROFILES.find((c) => c.code === normalized);
}

/**
 * Which active country a piece of text is about, from the place names it
 * mentions. The country named most often wins; no mention means null (never guessed).
 */
export function detectCountry(text: string, region?: Region): string | null {
  let best: { code: string; hits: number } | null = null;
  for (const c of activeCountries()) {
    if (region && c.region !== region) continue;
    let hits = 0;
    for (const p of c.places) {
      const re = new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
      hits += (text.match(re) ?? []).length;
    }
    if (hits && (!best || hits > best.hits)) best = { code: c.code, hits };
  }
  return best?.code ?? null;
}

/** Region of a country code; unknown codes count as international. */
export function regionOf(code: string): Region {
  return getCountryProfile(code)?.region ?? 'international';
}

export interface LeadBatchTarget {
  total: number;
  regions: Record<Region, number>;
}

/** Validates config/lead_batch.json: region targets are whole numbers that add up to the total. */
export function validateLeadBatch(raw: unknown): string[] {
  const b = raw as Partial<LeadBatchTarget>;
  const errors: string[] = [];
  if (!Number.isInteger(b?.total) || (b.total as number) < 1) errors.push('total must be a whole number above 0');
  let sum = 0;
  for (const r of REGIONS) {
    const n = b?.regions?.[r];
    if (!Number.isInteger(n) || (n as number) < 0) errors.push(`regions.${r} must be a whole number`);
    else sum += n as number;
  }
  if (errors.length === 0 && sum !== b.total) errors.push(`regions add up to ${sum}, but total is ${b.total}`);
  return errors;
}

export const LEAD_BATCH: LeadBatchTarget = (() => {
  const errors = validateLeadBatch(batchFile);
  if (errors.length) throw new Error(`Invalid config/lead_batch.json:\n- ${errors.join('\n- ')}`);
  return { total: batchFile.total, regions: batchFile.regions as Record<Region, number> };
})();

export function getIndustryProfile(code: string): IndustryProfile | undefined {
  return INDUSTRY_PROFILES.find((p) => p.code === code.trim().toLowerCase());
}

export function activeCountries(): CountryProfile[] {
  return COUNTRY_PROFILES.filter((c) => c.active);
}

export function activeIndustries(): IndustryProfile[] {
  return INDUSTRY_PROFILES.filter((p) => p.active);
}

/** v4.4: WhatsApp only when the country permits it AND the business shows it publicly. */
export function isChannelAllowed(
  countryCode: string,
  channel: OutreachChannel,
  opts: { publicWhatsAppShown?: boolean } = {}
): boolean {
  const country = getCountryProfile(countryCode);
  if (!country || !country.active || !country.permitted_channels.includes(channel)) return false;
  if (channel === 'whatsapp_business') return opts.publicWhatsAppShown === true;
  return true;
}
