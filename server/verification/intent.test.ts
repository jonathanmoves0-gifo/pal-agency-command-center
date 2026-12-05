import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntent, intentExpiry } from './intent';

const cls = (t: string) => classifyIntent(t).cls;

test('A: explicit buyers and procurement notices', () => {
  assert.equal(cls('Hey guys, I run a car wrap shop that does ~450k revenue. I\'m looking to automate my inbound calls to handle basic scheduling.'), 'A');
  assert.equal(cls('Hi all. Am looking for someone who can build an e-commerce website for me.'), 'A');
  assert.equal(cls('We are looking for an AI Automation Agency that can design, build, and deploy end-to-end AI automation systems.'), 'A');
  assert.equal(cls('Who should I hire for HubSpot setup? I run a small tutoring business.'), 'A');
  assert.equal(cls('I need a software developer that knows how to setup Whatsapp Business and create a chatbot'), 'A');
  const rfp = classifyIntent('Expression of Interest (EOI) – Website Design, Development and Donation Platform. Closing date: 13 December 2026.');
  assert.equal(rfp.cls, 'A');
  assert.equal(rfp.procurement, true);
  assert.equal(rfp.service, 'digital');
  assert.equal(rfp.deadline?.slice(0, 10), '2026-12-13');
});

test('B: replacing or comparing tools', () => {
  assert.equal(cls('Best affordable CRM for small business replacing HubSpot. I manage admin and sales for a small home services company.'), 'B');
  assert.equal(cls('We\'re currently using HubSpot for email marketing, but with our renewal coming up I was asked to explore alternatives to HubSpot.'), 'B');
});

test('C: a business describing a problem PAL solves, with no purchase stated', () => {
  assert.equal(cls('I run a small consulting business and one of my biggest pain points has been missed calls.'), 'C');
  // The same problem, not from the business itself, is only weak.
  assert.equal(cls('Most businesses are losing customers from missed calls.'), 'E');
});

test('F: sellers, job seekers and courses never pass as buyers', () => {
  assert.equal(cls('Do you need a website? I am a web developer, looking for small businesses to work with.'), 'F');
  assert.equal(cls('I do website for your business or company for only R999. DM me'), 'F');
  assert.equal(cls('Software developer in Ghana looking for work. Any leads?'), 'F');
  assert.equal(cls('Applied AI and business automation masterclass in Lagos'), 'F');
  assert.equal(cls('Starting an AI Automation Agency at 17 – Looking for Advice'), 'F');
  assert.equal(cls('Our team builds custom websites. Book a free call today.'), 'F');
});

test('E: receptionist and ordinary job vacancies are weak, never buyers', () => {
  assert.equal(cls('WE ARE HIRING – FRONT DESK RECEPTIONIST. Send your CV.'), 'E');
  assert.equal(cls('We\'re hiring: AI Automation Specialist, full-time, Johannesburg.'), 'E');
});

test('D: business triggers are supporting evidence', () => {
  assert.equal(cls('Thrilled to announce we are opening our second clinic in Nairobi next month!'), 'D');
});

test('educational questions are not purchases', () => {
  assert.equal(cls('How do I build a chatbot for my website with Python?'), 'E');
});

test('RFP deadlines decide expiry; otherwise the class window applies', () => {
  const published = new Date('2026-12-01T00:00:00Z');
  assert.equal(intentExpiry({ cls: 'A', deadline: '2026-12-13T23:59:00.000Z' }, published).toISOString().slice(0, 10), '2026-12-13');
  assert.equal(intentExpiry({ cls: 'A', deadline: null }, published).toISOString().slice(0, 10), '2026-12-31');
  assert.equal(intentExpiry({ cls: 'E', deadline: null }, published).toISOString().slice(0, 10), '2026-12-08');
});
