import test from 'node:test';
import assert from 'node:assert/strict';
import { selectBatch, type BatchLead } from './leadBatch';

let n = 0;
function lead(over: Partial<BatchLead>): BatchLead {
  n += 1;
  return {
    id: `b${n}`,
    name: `Business ${n}`,
    country: 'UG',
    region: 'africa',
    niche: 'dental',
    status: 'qualified',
    score: 70,
    band: 'B',
    failed_checks: [],
    problem: null,
    why: '',
    contact: '',
    scored_at: null,
    ...over,
  };
}

const target = { total: 5, regions: { africa: 2, international: 3 } };

test('picks the best leads per region, up to each region\'s target, best first', () => {
  const leads = [
    lead({ id: 'ug60', score: 60, band: 'C' }),
    lead({ id: 'ug90', score: 90, band: 'A+' }),
    lead({ id: 'za80', country: 'ZA', score: 80, band: 'A' }),
    lead({ id: 'us70', country: 'US', region: 'international', score: 70 }),
  ];
  const r = selectBatch(leads, target);
  assert.deepEqual(r.regions.africa.picked.map((l) => l.id), ['ug90', 'za80']);
  assert.deepEqual(r.regions.africa.reserve.map((l) => l.id), ['ug60']);
  // Africa cannot fill international places, and vice versa.
  assert.deepEqual(r.regions.international.picked.map((l) => l.id), ['us70']);
  assert.equal(r.regions.international.target, 3);
});

test('only leads that passed every check count; the rest are listed with a reason', () => {
  const leads = [
    lead({ id: 'ok', score: 70 }),
    lead({ id: 'failed', score: 95, band: 'Rejected', failed_checks: ['no allowed way to contact them'] }),
    lead({ id: 'unchecked', score: null, band: null, failed_checks: ['not checked yet'] }),
    lead({ id: 'turned-down', score: 88, band: 'A', status: 'rejected' }),
  ];
  const r = selectBatch(leads, target);
  assert.deepEqual(r.regions.africa.picked.map((l) => l.id), ['ok']);
  assert.deepEqual(r.not_ready.map((l) => l.id).sort(), ['failed', 'turned-down', 'unchecked']);
});

test('equal scores: the fresher problem ranks first', () => {
  const old = lead({ id: 'old', problem: { category: 'hiring', excerpt: '', source_url: '', platform: 'instagram', seen: '2026-12-01T00:00:00Z', expires: null, band: 'warm', band_reason: '' } });
  const fresh = lead({ id: 'fresh', problem: { category: 'hiring', excerpt: '', source_url: '', platform: 'instagram', seen: '2026-12-03T00:00:00Z', expires: null, band: 'hot', band_reason: '' } });
  assert.deepEqual(selectBatch([old, fresh], target).regions.africa.picked.map((l) => l.id), ['fresh', 'old']);
});

test('no leads means empty places, never filler', () => {
  const r = selectBatch([], target);
  assert.equal(r.regions.africa.picked.length, 0);
  assert.equal(r.regions.international.picked.length, 0);
});
