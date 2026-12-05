import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntent, intentExpiry, ownerVoice, wantsToImprove } from '../verification/intent';
import type { AreaResult } from '../verification/opportunity';
import type { ScoreSignal } from '../verification/score';
import { buildDraft, pickLead, recheck, type DraftInput, type FounderCheck } from './approach';

const now = new Date('2026-12-05T10:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function sig(text: string, age: number, platform = 'facebook', dateKnown = true): ScoreSignal {
  const r = classifyIntent(text);
  const date = daysAgo(age);
  return {
    cls: r.cls, service: r.service, date, dateKnown, expiry: intentExpiry(r, date),
    deadline: r.deadline ? new Date(r.deadline) : null, excerpt: text, source_url: `https://example.org/${platform}/${age}`,
    platform, specificity: r.specificity, specifics: r.specifics, urgent: r.urgent, procurement: r.procurement,
    ownerVoice: ownerVoice(text), motivation: wantsToImprove(text),
  };
}

const BUYER = 'I run a dental clinic in Kampala and I am looking for someone to set up a WhatsApp booking system that connects to our CRM. Budget $800.';
const GROWTH = 'Website of Smile Dental: "Our new branch in Ntinda is now open"';
const unknown: AreaResult = { level: 'unknown', reason: 'Nothing found.', source: null };
const areas = { fit: unknown, growth: unknown, problem: unknown, motivation: unknown, capacity: unknown, access: unknown };
const checked: FounderCheck = { open_status: 'open', provider_chosen: false, competition_providers: 1, last_buyer_activity_at: null, last_update_at: null, last_verified_at: daysAgo(0) };

function input(over: Partial<DraftInput> & Pick<DraftInput, 'lead' | 'recheck'>): DraftInput {
  return { now, name: 'Smile Dental', niche: 'dental', areas, website: null, reviewComplaints: 0, decisionMaker: null, channel: 'email', competition: 'unknown', palWebsite: null, ...over };
}

test('a request comes before motivation and growth; undated and expired signals are never used', () => {
  assert.equal(pickLead([sig(GROWTH, 3, 'website'), sig(BUYER, 2)], now)!.kind, 'buyer');
  assert.equal(pickLead([sig(GROWTH, 3, 'website'), sig(BUYER, 2, 'facebook', false)], now)!.kind, 'growth');
  assert.equal(pickLead([sig(BUYER, 45)], now), null);
});

test('recheck: what PAL cannot see is uncertain, and the message then does not assume the request is open', () => {
  const lead = pickLead([sig(BUYER, 2)], now)!;
  const rc = recheck(lead, null, now);
  assert.equal(rc.answers.replied.answer, 'uncertain');
  assert.equal(rc.answers.provider_chosen.answer, 'uncertain');
  assert.equal(rc.uncertain, true);
  const d = buildDraft(input({ lead, recheck: rc }));
  assert.match(d.text, /don't know whether you've already found someone/);
  assert.doesNotMatch(d.text, /asking for help/);
});

test('recheck: when you checked it is open with no provider chosen, the message can say so', () => {
  const lead = pickLead([sig(BUYER, 2)], now)!;
  const rc = recheck(lead, checked, now);
  assert.equal(rc.uncertain, false);
  assert.match(buildDraft(input({ lead, recheck: rc })).text, /asking for help with/);
});

test('recheck blocks a lead whose provider is chosen or whose post is closed', () => {
  const lead = pickLead([sig(BUYER, 2)], now)!;
  assert.ok(recheck(lead, { ...checked, provider_chosen: true }, now).blockers.length > 0);
  assert.ok(recheck(lead, { ...checked, open_status: 'closed' }, now).blockers.length > 0);
});

test('a growth message names the news and date, and states only what the website scan saw', () => {
  const lead = pickLead([sig(GROWTH, 9, 'website')], now)!;
  const rc = recheck(lead, null, now);
  assert.equal(rc.uncertain, false); // growth news is not a request
  const d = buildDraft(input({ lead, recheck: rc, website: { online_booking: false, live_chat: false } }));
  assert.match(d.text, /new branch in Ntinda/);
  assert.match(d.text, /26 November 2026/);
  assert.match(d.text, /can't book online on your website/);
  assert.equal(d.service, 'automation');
  assert.equal(Object.keys(d.diagnosis).length, 6);
});

test('every message is honest: no invented losses, no pressure, an opt-out, and a name only from their website', () => {
  for (const lead of [pickLead([sig(BUYER, 2)], now)!, pickLead([sig(GROWTH, 9, 'website')], now)!]) {
    for (const channel of ['email', 'whatsapp_business'] as const) {
      const d = buildDraft(input({ lead, recheck: recheck(lead, null, now), channel, reviewComplaints: 2 }));
      assert.doesNotMatch(d.text, /\b(lost|losing|revenue|guarantee|limited time|act now|don't miss)\b/i);
      assert.match(d.text, /reply "no"/);
      assert.match(d.text, /^Hello Smile Dental team,/);
      assert.match(d.text, /PAL Technologies/);
    }
  }
  const lead = pickLead([sig(BUYER, 2)], now)!;
  const named = buildDraft(input({ lead, recheck: recheck(lead, checked, now), decisionMaker: { name: 'Dr Jane Okello', role: 'Owner', source: 'https://smile.ug/about' } }));
  assert.match(named.text, /^Hello Dr Jane Okello,/);
});
