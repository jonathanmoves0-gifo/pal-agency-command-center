import test from 'node:test';
import assert from 'node:assert/strict';
import { newsLinks, reviewProblem, sentences, siteFacts, websiteSignal } from './signals';
import { classifyIntent } from './intent';

test('reviews: phone, call-back and booking problems are caught; praise is not', () => {
  assert.ok(reviewProblem('Tried calling three times, nobody answered and they never called back.'));
  assert.ok(reviewProblem("Still waiting for a quote after two weeks"));
  assert.ok(reviewProblem('I was double-booked and lost half a day'));
  assert.equal(reviewProblem('Friendly staff, quick appointment, highly recommend!'), null);
});

test('website: growth and systems news', () => {
  assert.equal(websiteSignal('We are excited to announce our new branch in Ntinda.')?.kind, 'growth');
  assert.equal(websiteSignal('Online booking is now available for all patients')?.kind, undefined);
  assert.equal(websiteSignal('Book online now available through our new booking system')?.kind, 'technology');
  assert.equal(websiteSignal('We offer root canals and whitening.'), null);
});

test('the classifier reads business-first signals by their source', () => {
  assert.equal(classifyIntent('Google review of X (1 stars, 2026-12-01): "Nobody picks up the phone"').cls, 'C');
  assert.equal(classifyIntent('Google review of X (5 stars, 2026-12-01): "Great service"').cls, 'F');
  // A business website says "we help…" about its own services: not a seller of PAL's services.
  assert.equal(classifyIntent('Website of X: "We help families smile. Our second clinic is now open in Kira."').cls, 'D');
  assert.equal(classifyIntent('Website of X: "We help families smile."').cls, 'F');
});

test('homepage facts: booking tools, chat, WhatsApp, enquiry form', () => {
  const f = siteFacts('<a href="https://calendly.com/x">Book</a><script src="https://embed.tawk.to/1"></script><a href="https://wa.me/256700000000">Chat</a><form><input type="email"></form>');
  assert.deepEqual(f, { online_booking: true, live_chat: true, whatsapp_link: true, enquiry_form: true, booking_tools: ['Calendly'] });
  assert.equal(siteFacts('<p>Call us on 0700 000000</p>').online_booking, false);
});

test('news links stay on the same site', () => {
  const html = '<a href="/news/opening">x</a><a href="https://other.com/news">y</a><a href="/services">z</a><a href="/careers/">c</a>';
  assert.deepEqual(newsLinks(html, 'https://clinic.ug/'), ['https://clinic.ug/news/opening', 'https://clinic.ug/careers/']);
  assert.ok(sentences('Short. This sentence is certainly long enough to keep around.').length === 1);
});
