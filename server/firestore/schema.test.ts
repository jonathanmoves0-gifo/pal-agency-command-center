import test from 'node:test';
import assert from 'node:assert/strict';
import { canDelete, immutableFields, isAppendOnly, validateRecord } from './schema';

const now = new Date('2026-12-04T10:00:00Z');
const common = { id: 'biz_1', created: now, updated: now, status: 'active', version: 1 };

const business = {
  ...common,
  name: 'Victoria Dental',
  normalised_domain: 'victoriadental.ug',
  country: 'UG',
  city: 'Kampala',
  niche: 'dental',
  identity_status: 'probable',
  canonical_social_links: ['https://instagram.com/victoriadental'],
};

test('a valid business passes', () => {
  assert.deepEqual(validateRecord('businesses', business), []);
});

test('shadow fields are rejected', () => {
  const errors = validateRecord('businesses', { ...business, isAdmin: true });
  assert.ok(errors.includes('unknown field "isAdmin"'));
});

test('missing, oversized and out-of-range values are rejected', () => {
  const errors = validateRecord('businesses', { ...business, name: 'x'.repeat(5000), country: 'Uganda', identity_status: 'trusted' });
  assert.ok(errors.some((e) => e.startsWith('name is longer')));
  assert.ok(errors.some((e) => e.startsWith('country has an invalid format')));
  assert.ok(errors.some((e) => e.startsWith('identity_status must be one of')));

  const { name: _omit, ...noName } = business;
  assert.ok(validateRecord('businesses', noName).includes('name is required'));
});

test('bad IDs and bad common fields are rejected', () => {
  const errors = validateRecord('businesses', { ...business, id: '../../bad!id', version: 0, created: 'yesterday' });
  assert.ok(errors.some((e) => e.startsWith('id has an invalid format')));
  assert.ok(errors.some((e) => e.startsWith('version must be at least 1')));
  assert.ok(errors.some((e) => e.startsWith('created must be a date')));
});

test('lead scores follow the v4.4 six-category model and bands', () => {
  const score = {
    ...common,
    id: 'score_1',
    business_id: 'biz_1',
    pain: 25,
    freshness: 15,
    solution_fit: 18,
    decision_maker: 0,
    contact: 8,
    commercial: 6,
    total: 72,
    band: 'B',
    gate_results: { identity: true, evidence: true, contact_route: true },
    explanations: { pain: 'Hiring post on 1 Dec' },
    model_version: 'v4.4-1',
  };
  assert.deepEqual(validateRecord('lead_scores', score), []);
  const errors = validateRecord('lead_scores', { ...score, pain: 31, band: 'Ready' });
  assert.ok(errors.some((e) => e.startsWith('pain must be at most 30')));
  assert.ok(errors.some((e) => e.startsWith('band must be one of')));
});

test('evidence, scores, usage and audit logs are append-only; suppression is never deleted', () => {
  for (const c of ['evidence_records', 'lead_scores', 'api_usage', 'audit_logs'] as const) {
    assert.equal(isAppendOnly(c), true, c);
    assert.equal(canDelete(c), false, c);
  }
  assert.equal(isAppendOnly('suppression_list'), false);
  assert.equal(canDelete('suppression_list'), false);
  assert.equal(canDelete('businesses'), true);
  assert.deepEqual(immutableFields('outreach_drafts'), ['id', 'created', 'business_id', 'channel']);
});

test('drafts have no field that triggers sending', () => {
  const draft = {
    ...common,
    id: 'draft_1',
    business_id: 'biz_1',
    channel: 'email',
    text: 'Hello',
    approval_status: 'pending',
  };
  assert.deepEqual(validateRecord('outreach_drafts', draft), []);
  assert.ok(validateRecord('outreach_drafts', { ...draft, send_now: true }).includes('unknown field "send_now"'));
});
