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

test('currency suggestions use clinic address and leave unknown locations unset', () => {
  const suggest = vm.runInNewContext(extract('suggestedMessengerCurrency', 'fillMessengerFacts') +
    '\nsuggestedMessengerCurrency');
  assert.equal(suggest('Cebu City, Philippines'), 'PHP');
  assert.equal(suggest('Pattaya, Thailand'), 'THB');
  assert.equal(suggest('Main Street'), '');
});

test('test preparation retries transport failures once and stops when the workspace changes', async () => {
  const temporary = '  function isTemporaryWorkspaceError';
  const retryStart = source.indexOf('  async function retryMessengerTest');
  const retryEnd = source.indexOf('  async function startSetupTest');
  const retry = vm.runInNewContext(source.slice(source.indexOf(temporary), source.indexOf('  async function retryWorkspaceRead')) +
    source.slice(retryStart, retryEnd) + '\nretryMessengerTest', { setTimeout: callback => callback() });
  let attempts = 0;
  assert.equal(await retry(async () => {
    if (++attempts === 1) throw Error('Failed to fetch');
    return 'prepared';
  }, () => true), 'prepared');
  assert.equal(attempts, 2);
  await assert.rejects(retry(async () => {
    ++attempts;
    throw Object.assign(Error('Page connection required'), { status: 409 });
  }, () => true), /Page connection required/);
  assert.equal(attempts, 3);
  await retry(async () => { ++attempts; throw Error('Failed to fetch'); }, () => false);
  assert.equal(attempts, 4);
});
