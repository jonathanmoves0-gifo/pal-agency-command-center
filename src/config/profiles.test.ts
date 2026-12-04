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

test('shipped profiles are valid and start with Uganda, South Africa, US and UK', () => {
  assert.deepEqual(validateCountryProfiles(COUNTRY_PROFILES), []);
  assert.deepEqual(validateIndustryProfiles(INDUSTRY_PROFILES), []);
  assert.deepEqual(
    activeCountries().map((c) => c.code).sort(),
    ['GB', 'UG', 'US', 'ZA']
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
