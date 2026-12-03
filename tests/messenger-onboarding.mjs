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
  assert.equal(stage({}), 1);
  assert.equal(stage({ facts }), 1);
  assert.equal(stage({ facts: { ...facts, hours: ' ' }, webhookVerified: true }), 2);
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

test('the Facebook return focuses the next actionable control', () => {
  const facts = { services: 'Exam', hours: 'By appointment', address: 'Test clinic', bookingRules: 'Staff confirm' };
  const focused = [];
  const control = name => ({ focus: () => focused.push(name) });
  const form = { hidden: true, querySelector: () => control('page-choice') };
  const context = {
    messengerOnboardingStep: stage,
    byId: id => id === 'clinic-messenger-page-choice' ? form : control(id),
    factsForm: { querySelector: () => control('clinic-details') }
  };
  const focusNext = vm.runInNewContext(extract('focusMessengerNextAction', 'renderMessengerGuide') +
    '\nfocusMessengerNextAction', context);
  focusNext({ selfService: true });
  form.hidden = false;
  focusNext({ selfService: true });
  focusNext({ selfService: true, webhookVerified: true });
  focusNext({ selfService: true, webhookVerified: true, facts });
  assert.deepEqual(focused, [
    'clinic-messenger-connect', 'page-choice', 'clinic-details', 'clinic-messenger-start-test'
  ]);
});
