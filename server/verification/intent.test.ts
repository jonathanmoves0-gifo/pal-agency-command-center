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

// Wording taken from the live searches of 4 Dec 2026, where these slipped through as buyers.
test('adverts, job posts, articles and closed tenders are not buyers', () => {
  assert.equal(cls('Looking for a Reliable GoHighLevel Expert? GoHighLevel CRM Setup & Customization 2. Workflow & Business Automation'), 'F');
  assert.equal(cls('If anyone is looking for a website developer or free website builder advice send me a message'), 'F');
  assert.equal(cls('[For Hire] Custom websites for small businesses'), 'F');
  assert.equal(cls("I'm looking for AI automation or AI agent implementation roles. Remote"), 'F');
  assert.equal(cls("I'm looking for a freelance web developer to collaborate with on client websites at Rhythm & Contrast."), 'F');
  assert.equal(cls("We're looking for a Lead Web Designer to join our remote, 6-person team at 1909 DIGITAL. This role will collaborate with our SEO specialist"), 'E');
  assert.equal(cls('What we\'re looking for: 1–3 years of relevant experience Strong hands-on experience with Zoho Desk'), 'E');
  assert.equal(cls('CRM Requirements & RFP Template: 42 requirements in 6 sections to select a CRM'), 'F');
  assert.equal(cls('AI Automation, Resident Communication & Operational Support Services. This RFP closed on 8 Oct 2026.'), 'E');
  assert.equal(cls('Has anyone here replaced HubSpot, Salesforce or another SaaS tool with an app built in Claude Code?'), 'E');
});

test('buyers who also write "DM me" are still buyers', () => {
  assert.equal(cls("I'm looking for someone who can set up AI automation for WhatsApp and phone calls. DM me or leave a comment if you can help."), 'A');
  assert.equal(cls('Looking for a website developer. Any recommendations?'), 'A');
});

test('Reddit snippets are read only up to the list of other posts', () => {
  const r = classifyIntent(
    'Onboarding a CRM manager at Christmas : r/CRM — wondering if Hubspot CRM is worth it for a growing team · Sales reps don\'t ... Looking for a CRM for a small business (11 users)',
    { url: 'https://www.reddit.com/r/CRM/comments/1yc5qxo/onboarding_a_crm_manag/' }
  );
  assert.notEqual(r.cls, 'A');
});

test('opportunity wording: motivation to improve, growth news, industry software', () => {
  assert.equal(cls("We're working to streamline our appointment booking so patients wait less."), 'C');
  assert.equal(cls('Bright Smile Dental opens its second clinic in Kira, now open from Monday.'), 'D');
  assert.equal(classifyIntent('Has anyone switched from Jobber to Housecall Pro for a 6-person plumbing company?').service, 'automation');
});

test('vendor adverts phrased as questions are sellers (live false positives, opportunity search)', () => {
  assert.equal(cls('Missed calls = missed patients. Looking for an AI receptionist for your dental practice? Orbit Online has you covered.'), 'F');
  assert.equal(cls('Are you starting a NEW dental practice? Looking for a Practice Management Software? We have you covered.'), 'F');
  assert.equal(cls('Looking for a simpler way to manage patient communication at your dental clinic?'), 'F');
  assert.equal(cls("Boosts Dental Clinic with Automation. For one dental clinic we've been working with, the next step is a new clinic."), 'F');
  assert.notEqual(cls('Building a demo AI receptionist for Dental clinic. Looking for the best LLM to use.'), 'A');
  // A real ask stays a buyer.
  assert.equal(cls('Can anyone recommend a reliable AI receptionist for a dental clinic in Canada? Looking for something affordable.'), 'A');
});
