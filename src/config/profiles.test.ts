import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COUNTRY_PROFILES,
  INDUSTRY_PROFILES,
  activeCountries,
  getCountryProfile,
  getIndustryProfile,
  isChannelAllowed,
  validateCountryProfiles,
  validateIndustryProfiles,
} from './profiles';

test('shipped profiles are valid: 5 African + 4 international countries (v4.4)', () => {
  assert.deepEqual(validateCountryProfiles(COUNTRY_PROFILES), []);
  assert.deepEqual(validateIndustryProfiles(INDUSTRY_PROFILES), []);
  assert.deepEqual(
    activeCountries().map((c) => c.code).sort(),
    ['AU', 'CA', 'GB', 'GH', 'KE', 'NG', 'UG', 'US', 'ZA']
  );
  assert.ok(getIndustryProfile('dental'));
  assert.ok(getIndustryProfile('home_services'));
});

test('getCountryProfile accepts the app\'s existing "UK" market code', () => {
  assert.equal(getCountryProfile('UK')?.code, 'GB');
  assert.equal(getCountryProfile('ug')?.currency, 'UGX');
  assert.equal(getCountryProfile('XX'), undefined);
});

test('validator catches bad codes, time zones, channels and duplicates', () => {
  const good = COUNTRY_PROFILES[0];
  const errors = validateCountryProfiles([
    { ...good, code: 'Uganda', time_zone: 'Mars/Base', permitted_channels: ['sms'] },
    good,
    good,
  ]);
  assert.ok(errors.some((e) => e.includes('2-letter ISO')));
  assert.ok(errors.some((e) => e.includes('unknown time_zone')));
  assert.ok(errors.some((e) => e.includes('unknown channel "sms"')));
  assert.ok(errors.some((e) => e.includes('duplicate code')));

  const industryErrors = validateIndustryProfiles([{ code: 'Dental', name: '', active: 'yes', pain_signals: [] }]);
  assert.ok(industryErrors.length >= 4);
});

test('WhatsApp is allowed only where permitted and shown publicly by the business', () => {
  assert.equal(isChannelAllowed('UG', 'whatsapp_business', { publicWhatsAppShown: true }), true);
  assert.equal(isChannelAllowed('UG', 'whatsapp_business'), false);
  assert.equal(isChannelAllowed('US', 'whatsapp_business', { publicWhatsAppShown: true }), false);
  assert.equal(isChannelAllowed('US', 'email'), true);
  assert.equal(isChannelAllowed('XX', 'email'), false);
});

test('every country belongs to a region; the batch target is 20 African + 30 international = 50', async () => {
  const { LEAD_BATCH, regionOf, validateLeadBatch } = await import('./profiles');
  assert.equal(regionOf('UG'), 'africa');
  assert.equal(regionOf('ZA'), 'africa');
  assert.equal(regionOf('US'), 'international');
  assert.equal(regionOf('UK'), 'international');
  assert.deepEqual(LEAD_BATCH, { total: 50, regions: { africa: 20, international: 30 } });
  assert.ok(validateLeadBatch({ total: 50, regions: { africa: 15, international: 30 } })[0].includes('add up to 45'));
  assert.ok(validateCountryProfiles([{ ...COUNTRY_PROFILES[0], region: 'europe' }]).some((e) => e.includes('region')));
});

test('detectCountry reads place names and never guesses', async () => {
  const { detectCountry } = await import('./profiles');
  assert.equal(detectCountry('Looking for a web developer in Nairobi'), 'KE');
  assert.equal(detectCountry('EOI for a website, Maiduguri, Borno State, Nigeria'), 'NG');
  assert.equal(detectCountry('Website designer needed in Johannesburg'), 'ZA');
  assert.equal(detectCountry('Looking for an AI receptionist for my shop'), null);
  assert.equal(detectCountry('Kampala and London offices', 'international'), 'GB');
});
