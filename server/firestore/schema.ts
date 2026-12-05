/**
 * PAL's Firestore schema (v4.4 Step 4 data model), enforced by the server.
 *
 * Browsers cannot reach Firestore (firestore.rules denies everything), so this
 * module is the gatekeeper for every write: strict field lists (no shadow
 * fields), types, size limits, allowed values, and which collections are
 * append-only. It mirrors the strict-schema pattern of the old rules.
 */

type FieldSpec =
  | { type: 'string'; required?: boolean; max: number; min?: number; enum?: readonly string[]; pattern?: RegExp }
  | { type: 'number'; required?: boolean; min?: number; max?: number; integer?: boolean }
  | { type: 'boolean'; required?: boolean }
  | { type: 'timestamp'; required?: boolean }
  | { type: 'string[]'; required?: boolean; maxItems: number; maxLength: number }
  | { type: 'map'; required?: boolean; maxKeys: number };

export interface CollectionSpec {
  fields: Record<string, FieldSpec>;
  /** Records are written once and never changed or deleted. */
  appendOnly?: boolean;
  /** Records can never be deleted (they may still be updated). */
  noDelete?: boolean;
  /** Fields that cannot change after creation, beyond the common ones. */
  immutable?: string[];
}

const str = (max: number, extra: Partial<Extract<FieldSpec, { type: 'string' }>> = {}): FieldSpec => ({
  type: 'string',
  max,
  ...extra,
});
const req = (max: number, extra: Partial<Extract<FieldSpec, { type: 'string' }>> = {}): FieldSpec => ({
  type: 'string',
  max,
  required: true,
  min: 1,
  ...extra,
});
const id = (required = true): FieldSpec => ({ type: 'string', max: 128, required, min: 1, pattern: ID_PATTERN });
const url = (required = false): FieldSpec => ({ type: 'string', max: 2048, required, pattern: /^https?:\/\// });
const list = (maxItems: number, maxLength = 200): FieldSpec => ({ type: 'string[]', maxItems, maxLength });
const num = (min: number, max: number, required = true, integer = false): FieldSpec => ({
  type: 'number',
  min,
  max,
  required,
  integer,
});
const when = (required = false): FieldSpec => ({ type: 'timestamp', required });

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'linkedin', 'reddit', 'youtube', 'x', 'website', 'maps', 'manual', 'apollo'] as const;
export const CHANNELS = ['instagram', 'facebook', 'whatsapp_business', 'linkedin', 'email'] as const;
export const BANDS = ['A+', 'A', 'B', 'C', 'Rejected'] as const;
export const INTENT_CLASSES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export const OPEN_STATUSES = ['open', 'closed', 'uncertain'] as const;
export const CAMPAIGNS = ['buyer', 'procurement', 'evaluation', 'problem', 'growth', 'operations', 'technology', 'reviews', 'website'] as const;
export const SERVICES = ['automation', 'intelligence', 'digital'] as const;
/** Old problem signals (kept for history) and buying-intent signals. */
export const SIGNAL_CATEGORIES = ['ads', 'hiring', 'complaint', 'site_change', 'social_question', 'active_buyer', 'vendor_evaluation', 'problem_aware', 'business_trigger', 'weak'] as const;

/** Every record also has these (v4.4: "ID, created, updated, status, version"). */
export const COMMON_FIELDS: Record<string, FieldSpec> = {
  id: id(),
  created: when(true),
  updated: when(true),
  status: req(40),
  version: num(1, 1_000_000, true, true),
};

export const COLLECTIONS = {
  businesses: {
    fields: {
      name: req(160),
      normalised_domain: str(253, { pattern: /^[a-z0-9.-]*$/ }),
      country: req(2, { pattern: /^[A-Z]{2}$/ }),
      city: str(120),
      niche: req(40, { pattern: /^[a-z][a-z0-9_]*$/ }),
      identity_status: req(20, { enum: ['unverified', 'probable', 'verified', 'rejected'] }),
      canonical_social_links: list(10, 2048),
      // Duplicate detection: "domain:x.ug", "instagram:handle" … (never the name).
      identity_keys: list(20, 200),
      // Lower-case name, used only to warn about *possible* duplicates.
      name_key: str(160),
      source: str(40),
      // Public business contact routes, from their own website or Maps listing (never guessed).
      public_email: str(254),
      public_whatsapp: str(30),
      public_phone: str(40),
      routes_source: url(false),
    },
  },
  contacts: {
    fields: {
      business_id: id(),
      name: str(120),
      role: str(120),
      source_url: url(true),
      verified_date: when(),
      channel_types: list(5, 40),
    },
  },
  social_profiles: {
    fields: {
      business_id: id(),
      platform: req(20, { enum: PLATFORMS }),
      url: url(true),
      how_linked: req(20, { enum: ['website_link', 'bio_link', 'manual'] }),
    },
  },
  evidence_records: {
    appendOnly: true,
    fields: {
      business_id: id(),
      source_url: url(true),
      platform: req(20, { enum: PLATFORMS }),
      published_date: when(),
      observed_date: when(true),
      excerpt: req(1000),
      kind: req(20, { enum: ['observed', 'indication', 'confirmed'] }),
    },
  },
  // The business list (Audit & Plan v5.0 §5, "Business Universe"): real
  // businesses in the target industries, from Google Maps, before any of
  // them is a lead. Scanned for growth and problem signals; never contacted.
  prospects: {
    immutable: ['place_id'],
    fields: {
      name: req(160),
      country: req(2, { pattern: /^[A-Z]{2}$/ }),
      city: str(120),
      niche: req(40, { pattern: /^[a-z][a-z0-9_]*$/ }),
      place_id: req(200),
      maps_url: url(true),
      website: url(false),
      phone: str(60),
      address: str(300),
      category: str(120),
      rating: num(0, 5, false),
      reviews_count: num(0, 1_000_000, false, true),
      // Listings with the same name found in the same search (a chain or several branches).
      branches: num(1, 1000, false, true),
      website_status: str(20, { enum: ['unscanned', 'none', 'scanned', 'unreachable', 'blocked'] }),
      online_booking: { type: 'boolean' },
      live_chat: { type: 'boolean' },
      whatsapp_link: { type: 'boolean' },
      enquiry_form: { type: 'boolean' },
      booking_tools: list(10, 60),
      reviews_checked: num(0, 1000, false, true),
      signal_count: num(0, 1000, false, true),
      last_signal_at: when(),
      last_scanned_at: when(),
      last_reviews_at: when(),
    },
  },
  // Posts found by web search, waiting for Jonathan to confirm or reject
  // (v4.4: TikTok, Reddit etc. "web search finds public posts; Jonathan confirms each one").
  discovery_candidates: {
    immutable: ['connector', 'url'],
    fields: {
      connector: req(40),
      platform: req(20, { enum: PLATFORMS }),
      url: url(true),
      title: str(300),
      snippet: str(1000),
      query: str(300),
      country: str(2, { pattern: /^[A-Z]{2}$/ }),
      niche: req(40, { pattern: /^[a-z][a-z0-9_]*$/ }),
      published_date: when(),
      service: str(20, { enum: SERVICES }),
      campaign: str(20, { enum: CAMPAIGNS }),
      // Business-first signals: the business in PAL's list it belongs to, and a link that identifies it.
      prospect_id: id(false),
      identity_link: url(false),
      intent_class: str(1, { enum: INTENT_CLASSES }),
      reviewer_decision: req(20, { enum: ['pending', 'accepted', 'rejected'] }),
      reviewed_by: str(200),
      business_id: id(false),
      // Freshness (Audit & Plan v5.0 §6): where the date came from, and the
      // other five dates kept beside the publication date ("created" = discovered).
      date_source: str(10, { enum: ['page', 'url_id', 'founder', 'search', 'snippet'] }),
      last_verified_at: when(),
      last_update_at: when(),
      last_buyer_activity_at: when(),
      last_competition_check_at: when(),
      open_status: str(12, { enum: OPEN_STATUSES }),
      check_note: str(300),
      // Competition (§10): distinct providers seen replying, and whether one was chosen.
      competition_providers: num(0, 1000, false, true),
      provider_chosen: { type: 'boolean' },
    },
  },
  signals: {
    immutable: ['evidence_ids', 'category'],
    fields: {
      business_id: id(),
      evidence_ids: list(20, 128),
      category: req(20, { enum: SIGNAL_CATEGORIES }),
      service: str(20, { enum: SERVICES }),
      confidence: num(0, 1),
      expiry_date: when(true),
      reviewer_decision: str(20, { enum: ['pending', 'accepted', 'rejected'] }),
    },
  },
  lead_scores: {
    appendOnly: true,
    fields: {
      business_id: id(),
      // Buying-intent model (intent-v1).
      intent: num(0, 35, false),
      specificity: num(0, 20, false),
      fit: num(0, 15, false),
      urgency: num(0, 10, false),
      evidence_confidence: num(0, 100, false),
      // Earlier problem-signal model (v4.4-rules-1), kept so old scores still read.
      pain: num(0, 30, false),
      freshness: num(0, 20, false),
      solution_fit: num(0, 20, false),
      commercial: num(0, 10, false),
      decision_maker: num(0, 10, false),
      contact: num(0, 10, false),
      // Opportunity model (opportunity-v1, Audit & Plan v5.0 §7).
      growth: num(0, 15, false),
      problem: num(0, 20, false),
      motivation: num(0, 20, false),
      readiness: num(0, 15, false),
      service_fit: num(0, 10, false),
      capacity: num(0, 10, false),
      access: num(0, 5, false),
      competition: num(0, 5, false),
      readiness_areas: { type: 'map', maxKeys: 6 },
      ready: { type: 'boolean' },
      total: num(0, 100),
      band: req(10, { enum: BANDS }),
      gate_results: { type: 'map', required: true, maxKeys: 10 },
      explanations: { type: 'map', required: true, maxKeys: 10 },
      model_version: req(40),
    },
  },
  outreach_drafts: {
    immutable: ['business_id', 'channel'],
    fields: {
      business_id: id(),
      channel: req(20, { enum: CHANNELS }),
      text: req(4000),
      approval_status: req(20, { enum: ['pending', 'approved', 'rejected'] }),
      approved_by: str(128),
      sent_by_founder_at: when(),
      subject: str(200),
      contact: str(254),
      // The mini diagnosis (blueprint §10) and the recheck answers at draft time.
      diagnosis: { type: 'map', maxKeys: 8 },
      recheck: { type: 'map', maxKeys: 8 },
      uncertain: { type: 'boolean' },
      competition_level: str(20, { enum: ['low', 'moderate', 'high', 'saturated', 'unknown'] }),
      stand_out_reason: str(500),
      score_total: num(0, 100, false),
      decided_at: when(),
    },
  },
  suppression_list: {
    noDelete: true,
    fields: {
      business_id: id(false),
      contact: str(254),
      reason: req(200),
      date: when(true),
    },
  },
  workflow_runs: {
    fields: {
      kind: req(40),
      started: when(true),
      finished: when(),
      leads_found: num(0, 100_000, false, true),
      error: str(1000),
    },
  },
  api_usage: {
    appendOnly: true,
    fields: {
      at: req(40),
      month: req(7, { pattern: /^\d{4}-\d{2}$/ }),
      provider: req(20, { enum: ['gemini', 'openrouter', 'huggingface', 'apify', 'apollo'] }),
      model: req(120),
      purpose: req(60),
      estimated_cost_usd: num(0, 100),
    },
  },
  budget_months: {
    // Running total per month for the budget guard (added beyond v4.4).
    fields: {
      month: req(7, { pattern: /^\d{4}-\d{2}$/ }),
      spent_usd: num(0, 1_000_000),
      calls: num(0, 10_000_000, true, true),
    },
  },
  audit_logs: {
    appendOnly: true,
    fields: {
      actor: req(254),
      action: req(60),
      collection: req(60),
      record_id: id(),
      before: { type: 'map', maxKeys: 40 },
      after: { type: 'map', maxKeys: 40 },
    },
  },
} satisfies Record<string, CollectionSpec>;

export type CollectionName = keyof typeof COLLECTIONS;

export function isCollectionName(name: string): name is CollectionName {
  return Object.prototype.hasOwnProperty.call(COLLECTIONS, name);
}

function isTimestampLike(v: unknown): boolean {
  if (v instanceof Date) return !Number.isNaN(v.getTime());
  return Boolean(v && typeof v === 'object' && typeof (v as { toDate?: unknown }).toDate === 'function');
}

function checkField(name: string, spec: FieldSpec, value: unknown, errors: string[]) {
  if (value === undefined || value === null) {
    if (spec.required) errors.push(`${name} is required`);
    return;
  }
  switch (spec.type) {
    case 'string':
      if (typeof value !== 'string') return void errors.push(`${name} must be text`);
      if (value.length > spec.max) errors.push(`${name} is longer than ${spec.max} characters`);
      if (spec.min !== undefined && value.trim().length < spec.min) errors.push(`${name} is required`);
      if (spec.enum && !spec.enum.includes(value)) errors.push(`${name} must be one of: ${spec.enum.join(', ')}`);
      if (spec.pattern && value.length > 0 && !spec.pattern.test(value)) errors.push(`${name} has an invalid format`);
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return void errors.push(`${name} must be a number`);
      if (spec.integer && !Number.isInteger(value)) errors.push(`${name} must be a whole number`);
      if (spec.min !== undefined && value < spec.min) errors.push(`${name} must be at least ${spec.min}`);
      if (spec.max !== undefined && value > spec.max) errors.push(`${name} must be at most ${spec.max}`);
      return;
    case 'boolean':
      if (typeof value !== 'boolean') errors.push(`${name} must be true or false`);
      return;
    case 'timestamp':
      if (!isTimestampLike(value)) errors.push(`${name} must be a date`);
      return;
    case 'string[]':
      if (!Array.isArray(value)) return void errors.push(`${name} must be a list`);
      if (value.length > spec.maxItems) errors.push(`${name} has more than ${spec.maxItems} items`);
      if (value.some((s) => typeof s !== 'string' || s.length > spec.maxLength)) {
        errors.push(`${name} items must be text of at most ${spec.maxLength} characters`);
      }
      return;
    case 'map':
      if (typeof value !== 'object' || Array.isArray(value) || isTimestampLike(value)) {
        return void errors.push(`${name} must be a map`);
      }
      if (Object.keys(value as object).length > spec.maxKeys) errors.push(`${name} has more than ${spec.maxKeys} keys`);
      return;
  }
}

/**
 * Validate a complete record (common fields included). Returns a list of
 * problems; empty means the record may be written.
 */
export function validateRecord(collection: CollectionName, record: Record<string, unknown>): string[] {
  const spec = COLLECTIONS[collection] as CollectionSpec;
  const allFields: Record<string, FieldSpec> = { ...COMMON_FIELDS, ...spec.fields };
  const errors: string[] = [];
  for (const key of Object.keys(record)) {
    if (!(key in allFields)) errors.push(`unknown field "${key}"`);
  }
  for (const [name, fieldSpec] of Object.entries(allFields)) {
    checkField(name, fieldSpec, record[name], errors);
  }
  return errors;
}

/** Fields an update may never change. */
export function immutableFields(collection: CollectionName): string[] {
  const spec = COLLECTIONS[collection] as CollectionSpec;
  return ['id', 'created', ...(spec.immutable ?? [])];
}

export function isAppendOnly(collection: CollectionName): boolean {
  return Boolean((COLLECTIONS[collection] as CollectionSpec).appendOnly);
}

export function canDelete(collection: CollectionName): boolean {
  const spec = COLLECTIONS[collection] as CollectionSpec;
  return !spec.appendOnly && !spec.noDelete;
}
