/** Typed calls to PAL's server. Every number on the dashboard comes from here. */
import { authFetch } from '../auth/firebaseClient';

export interface Budget {
  month: string;
  spent_usd: number;
  cap_usd: number;
  kill_switch: boolean;
  blocked: boolean;
}

export interface Summary {
  leads_total: number;
  to_review: number;
  evidence_total: number;
  budget: Budget;
  connectors_on: number;
  connectors_total: number;
  apollo: boolean;
}

export interface Connector {
  id: string;
  name: string;
  tier: number;
  active: boolean;
  note: string;
}

export interface Evidence {
  source_url: string;
  platform: string;
  excerpt: string;
  observed_date: string | null;
}

export interface Lead {
  id: string;
  name: string;
  country: string;
  niche: string;
  domain?: string;
  identity_status: string;
  status?: string;
  created: string;
  latest_evidence: Evidence | null;
  score: { total: number; band: string; gates_passed: boolean } | null;
}

export interface LeadScore {
  id: string;
  total: number;
  band: string;
  /** Points per category; the categories depend on model_version. */
  points: Record<string, number>;
  evidence_confidence: number | null;
  gate_results: Record<string, string>;
  explanations: Record<string, string>;
  /** Six readiness areas (opportunity-v1), each "strong|supporting|unknown|contradictory: reason". */
  readiness_areas?: Record<string, string>;
  ready?: boolean | null;
  created: string;
  model_version: string;
}

export interface LeadDetail {
  business: { id: string; name: string; country: string; niche: string; domain: string; status: string; identity_status: string; links: string[] };
  evidence: Array<{ id: string; source_url: string; platform: string; excerpt: string; kind: string; observed_date: string | null; published_date: string | null }>;
  signals: Array<{ id: string; category: string; confidence: number; expiry_date: string | null; evidence_ids: string[] }>;
  contacts: Array<{ name: string; role: string; source_url: string }>;
  score: LeadScore | null;
}

export interface Candidate {
  id: string;
  connector: string;
  platform: string;
  url: string;
  title: string;
  snippet: string;
  country: string;
  niche: string;
  service: string;
  campaign: string;
  published_date: string | null;
  date_source: DateSource | null;
  created: string;
  last_verified_at: string | null;
  last_update_at: string | null;
  last_buyer_activity_at: string | null;
  last_competition_check_at: string | null;
  open_status: OpenStatus | null;
  competition_providers: number | null;
  provider_chosen: boolean | null;
  check_note: string;
  freshness: { band: FreshBand; label: string; age_days: number | null; active: boolean; proven: boolean; expires: string | null; reason: string };
  intent: { cls: IntentClass; label: string; matched: string; reason: string; service: string | null; deadline: string | null; urgent: boolean };
}

export type IntentClass = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type FreshBand = 'hot' | 'warm' | 'cooling' | 'old' | 'expired' | 'unknown';
export type DateSource = 'page' | 'url_id' | 'founder' | 'search' | 'snippet';
export type OpenStatus = 'open' | 'closed' | 'uncertain';
export interface CheckInput {
  post_date?: string;
  last_activity_date?: string;
  open_status?: OpenStatus;
  competition_providers?: number;
  provider_chosen?: boolean;
  note?: string;
}
export type PalService = 'automation' | 'intelligence' | 'digital';

export interface SearchQuality {
  posts: number;
  by_class: Record<IntentClass, number>;
  buyer_rate: number;
  problem_aware_rate: number;
  false_positive_rate: number | null;
  reviewed_buyers: number;
  business_verification_rate: number | null;
  contact_verification_rate: number | null;
  checked_leads: number;
}

export interface CaptureResult {
  business_id: string;
  business_name: string;
  is_new_business: boolean;
  possible_duplicates: Array<{ id: string; name: string }>;
}

export interface RunResult {
  found: number;
  added?: number;
  duplicates?: number;
  to_review?: number;
  already_seen?: number;
  by_class?: Record<IntentClass, number>;
}

export type Region = 'africa' | 'international';

export interface Prospect {
  id: string;
  name: string;
  country: string;
  city: string;
  niche: string;
  maps_url: string;
  website: string | null;
  phone: string;
  rating: number | null;
  reviews_count: number | null;
  branches: number;
  website_status: string;
  online_booking: boolean | null;
  live_chat: boolean | null;
  whatsapp_link: boolean | null;
  enquiry_form: boolean | null;
  booking_tools: string[];
  signal_count: number;
  last_scanned_at: string | null;
  created: string;
}
export interface ProspectList { prospects: Prospect[]; total: number; scanned: number; with_signals: number }
export interface UniverseResult { places: number; added: number; already_listed: number; reviews_read: number; review_signals: number; estimated_cost_usd: number }
export interface OutreachDraft {
  id: string;
  business_id: string;
  business_name: string;
  country: string;
  channel: string;
  contact: string;
  subject: string;
  text: string;
  approval_status: string;
  status: 'pending' | 'approved' | 'rejected' | 'sent';
  diagnosis: Record<string, string>;
  recheck: Record<string, string>;
  uncertain: boolean;
  competition_level: string;
  stand_out_reason: string;
  score_total: number | null;
  outreach_rules: string[];
  created: string;
  sent_at: string | null;
}
export interface ScanSummary { scanned: number; with_signals: number; signals: number; unreachable: number }

export interface BatchLead {
  id: string;
  name: string;
  country: string;
  region: Region;
  niche: string;
  status: string;
  score: number | null;
  band: string | null;
  failed_checks: string[];
  problem: { category: string; excerpt: string; source_url: string; platform: string; seen: string | null; expires: string | null; band: FreshBand; band_reason: string } | null;
  why: string;
  contact: string;
  scored_at: string | null;
}

export interface LeadBatch {
  target: number;
  regions: Record<Region, { target: number; picked: BatchLead[]; reserve: BatchLead[] }>;
  not_ready: BatchLead[];
  funnel: { posts_found: number; posts_waiting: number; posts_rejected: number; leads_saved: number; passed_checks: number; in_batch: number; approved: number };
}

async function readJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  // Never show a half-empty screen: a reply that is not PAL data is an error.
  if (!body || typeof body !== "object") throw new Error("PAL's server sent an unexpected reply. Refresh the page.");
  return body;
}

const post = (url: string, body?: unknown) =>
  authFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

export const api = {
  summary: async () => readJson<Summary>(await authFetch('/api/dashboard/summary')),
  batch: async () => readJson<LeadBatch>(await authFetch('/api/batch')),
  connectors: async () => readJson<{ connectors: Connector[]; apollo?: boolean }>(await authFetch('/api/discovery/connectors')),
  leads: async (limit = 100) =>
    (await readJson<{ businesses: Lead[] }>(await authFetch(`/api/discovery/recent?limit=${limit}`))).businesses,
  candidates: async () => (await readJson<{ candidates: Candidate[] }>(await authFetch('/api/discovery/candidates'))).candidates,
  capture: async (input: {
    link: string;
    business_name: string;
    extra_links: string[];
    country: string;
    niche: string;
    what_you_saw: string;
  }) => readJson<CaptureResult>(await post('/api/discovery/capture', input)),
  run: async (connector: string, opts: { country?: string; niche?: string; city?: string; service?: PalService; market?: Region; hunt?: 'buyers' | 'opportunities' }) =>
    readJson<RunResult>(await post('/api/discovery/run', { connector, ...opts })),
  confirm: async (id: string, business_name: string, extra_link: string, country: string, post_date: string) =>
    readJson<CaptureResult>(await post(`/api/discovery/candidates/${id}/confirm`, { business_name, extra_link, country, post_date })),
  check: async (id: string, input: CheckInput) => readJson<Candidate>(await post(`/api/discovery/candidates/${id}/check`, input)),
  recheck: async (id: string) =>
    readJson<{ opened: boolean; date_found: boolean; closed: boolean; note: string }>(await post(`/api/discovery/candidates/${id}/recheck`)),
  refreshDates: async () =>
    readJson<{ checked: number; dated: number; closed: number; opened: number }>(await post('/api/discovery/candidates/refresh-dates')),
  rejectExpired: async () => readJson<{ rejected: number }>(await post('/api/discovery/candidates/reject-expired')),
  rejectClasses: async (classes: IntentClass[]) => readJson<{ rejected: number }>(await post('/api/discovery/candidates/reject-classes', { classes })),
  universe: async () => readJson<ProspectList>(await authFetch('/api/universe')),
  buildUniverse: async (input: { country: string; city: string; niche: string; max: number; reviews: number }) =>
    readJson<UniverseResult>(await post('/api/universe/build', input)),
  scanUniverse: async () => readJson<ScanSummary>(await post('/api/universe/scan')),
  draft: async (id: string, stand_out_reason?: string) =>
    readJson<{ id: string; uncertain: boolean; competition_level: string }>(await post(`/api/leads/${id}/draft`, { stand_out_reason })),
  outreach: async () => readJson<{ drafts: OutreachDraft[]; website_live: boolean; pal_website: string | null }>(await authFetch('/api/outreach')),
  decideDraft: async (id: string, decision: 'approved' | 'rejected', text?: string, subject?: string) =>
    readJson<{ ok: boolean }>(await post(`/api/outreach/${id}/decision`, { decision, text, subject })),
  markSent: async (id: string) => readJson<{ ok: boolean }>(await post(`/api/outreach/${id}/sent`)),
  suppress: async (business_id: string, contact: string, reason: string) => readJson<{ ok: boolean }>(await post('/api/outreach/suppress', { business_id, contact, reason })),
  quality: async () => readJson<SearchQuality>(await authFetch('/api/discovery/quality')),
  reject: async (id: string) => readJson<{ ok: boolean }>(await post(`/api/discovery/candidates/${id}/reject`)),
  verify: async (id: string) => readJson<{ identity_status: string; website_checked: boolean; score: { total: number; band: string; gates_passed: boolean } }>(await post(`/api/leads/${id}/verify`)),
  detail: async (id: string) => readJson<LeadDetail>(await authFetch(`/api/leads/${id}`)),
  decide: async (id: string, decision: 'approved' | 'rejected') => readJson<{ ok: boolean }>(await post(`/api/leads/${id}/decision`, { decision })),
  apollo: async (id: string) => readJson<{ found: boolean; summary: string }>(await post(`/api/leads/${id}/apollo`)),
};
