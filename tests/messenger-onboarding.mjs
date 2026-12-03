import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../assets/clinic.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../clinic/index.html', import.meta.url), 'utf8');
const extract = (start, end) => source.slice(source.indexOf('  function ' + start), source.indexOf('  function ' + end));
const stage = vm.runInNewContext(extract('hasMessengerFacts', 'messengerTestChat') +
  extract('messengerOnboardingStep', 'renderMessengerGuide') + '\nmessengerOnboardingStep');

test('Messenger onboarding resumes at the first step the clinic has yet to complete', () => {
  const facts = { services: 'Exam', hours: 'By appointment', address: 'Test clinic', bookingRules: 'Staff confirm' };
  assert.equal(stage({ facts: { ...facts, hours: ' ' }, webhookVerified: true }), 1);
  assert.equal(stage({ facts }), 2);
  assert.equal(stage({ facts, webhookVerified: true }), 3);
  assert.equal(stage({ facts, webhookVerified: true, testPassed: true }), 4);
  assert.equal(stage({ facts, webhookVerified: true, testPassed: true, selfServiceStatus: 'connected' }), 0);
});

test('the test result has a setup-tests destination and distinct launch control', () => {
  for (const id of ['clinic-messenger-facts-save', 'clinic-messenger-launch-step', 'clinic-messenger-view-booking-test', 'clinic-messenger-activate']) {
    assert.equal(html.split('id="' + id + '"').length, 2);
  }
  assert.match(html, /data-filter="tests"/);
  assert.match(source, /openInboxFilter\('tests'\)/);
});
