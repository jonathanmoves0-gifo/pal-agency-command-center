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
  pain: number;
  freshness: number;
  solution_fit: number;
  decision_maker: number;
  contact: number;
  commercial: number;
  gate_results: Record<string, string>;
  explanations: Record<string, string>;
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
  created: string;
  signal: { category: string; matched: string } | null;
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
}

export type Region = 'africa' | 'international';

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
  problem: { category: string; excerpt: string; source_url: string; platform: string; seen: string | null; expires: string | null } | null;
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
  run: async (connector: string, country: string, niche: string, city: string) =>
    readJson<RunResult>(await post('/api/discovery/run', { connector, country, niche, city })),
  confirm: async (id: string, business_name: string, extra_link: string) =>
    readJson<CaptureResult>(await post(`/api/discovery/candidates/${id}/confirm`, { business_name, extra_link })),
  reject: async (id: string) => readJson<{ ok: boolean }>(await post(`/api/discovery/candidates/${id}/reject`)),
  verify: async (id: string) => readJson<{ identity_status: string; website_checked: boolean; score: { total: number; band: string; gates_passed: boolean } }>(await post(`/api/leads/${id}/verify`)),
  detail: async (id: string) => readJson<LeadDetail>(await authFetch(`/api/leads/${id}`)),
  decide: async (id: string, decision: 'approved' | 'rejected') => readJson<{ ok: boolean }>(await post(`/api/leads/${id}/decision`, { decision })),
  apollo: async (id: string) => readJson<{ found: boolean; summary: string }>(await post(`/api/leads/${id}/apollo`)),
};
