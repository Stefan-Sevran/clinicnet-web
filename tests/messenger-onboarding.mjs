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

test('a new location starts Messenger setup and a selected Page resumes it', () => {
  const setup = { accountId: 'a', locationId: 'l', selfService: true, facts: null };
  const context = vm.createContext({
    messengerSetups: [setup], messengerOnboardingStep: stage, canManageClinic: true,
    byId: id => ({ value: id === 'clinic-account' ? 'a' : 'l' })
  });
  const action = vm.runInContext(extract('channelPresentation', 'openInboxFilter') +
    extract('connectClinicAction', 'renderConnectClinic') +
    "\n() => connectClinicAction('facebook_messenger', channelPresentation('facebook_messenger').stage)[0]", context);
  assert.equal(action(), 'Set up');
  setup.pageUrl = 'https://www.facebook.com/12345';
  assert.equal(action(), 'Continue setup');
  assert.doesNotMatch(html.match(/<section id="clinic-create"[\s\S]*?<\/section>/)?.[0] || '', /clinic-step/);
});

test('Messenger tests stay in setup and the launch control stays separate', () => {
  for (const id of ['clinic-messenger-facts-save', 'clinic-messenger-launch-step', 'clinic-messenger-test-result', 'clinic-messenger-activate']) {
    assert.equal(html.split('id="' + id + '"').length, 2);
  }
  assert.match(html, /data-filter="tests"/);
  assert.match(html, /id="clinic-messenger-test-result"[^>]*hidden>[\s\S]*?<summary>Latest test result<\/summary>/);
  assert.doesNotMatch(html, /id="clinic-messenger-(open-daily|view-booking-test|profile-facts)"/);
  assert.match(html, /id="clinic-messenger-edit-facts"[^>]*>Review Messenger setup details</);
  assert.match(source, /await refreshActivity\(true, \{ allowOutsideDaily: true \}\);\s+renderChannels/);
});

test('latest completed test opens inline and collapses when the result changes', () => {
  const note = {};
  const panel = { dataset: {}, querySelector: () => note };
  let parent = null;
  function step() {
    const item = { contains: node => parent === item && node === panel,
      append: () => { parent = item; } };
    return item;
  }
  const testStep = step(), activationStep = step();
  const render = vm.runInNewContext(extract('renderMessengerTestResult', 'renderMessengerGuide') +
    '\nrenderMessengerTestResult', { byId: () => panel, clinicTimeZone: () => 'Asia/Manila' });
  const sample = { event_key:'sample-1', occurred_at:'2026-12-06T10:00:00Z' };
  render(sample, activationStep, 'clinic');
  assert.equal(parent,activationStep);
  assert.equal(panel.hidden,false);
  assert.equal(panel.open,false);
  assert.match(note.textContent,/Sample request received.*6:00 PM/);
  panel.open = true;
  render(sample, testStep, 'clinic');
  assert.equal(parent,testStep);
  assert.equal(panel.open,true);
  render(null, testStep, 'clinic');
  assert.equal(panel.hidden,true);
  assert.equal(panel.open,false);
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

test('test history is scoped to the clinic Page and a retest needs its own reply', () => {
  const helpers = extract('isMessengerSetupSample', 'hasMessengerFacts');
  const setup = { selfService: true, testPassed: true, accountId: 'a', locationId: 'l', pageUrl: 'https://www.facebook.com/12345' };
  const room = vm.createContext({ selectedMessengerGuide: () => setup, setupTest: { testId: 'new' }, guideInbox: [] });
  const evaluate = source => vm.runInContext(source, room);
  evaluate(helpers);
  const sample = (id, pageId = '12345', location_id = 'l') => ({
    channel: 'facebook_messenger', account_id: 'a', location_id,
    details: { demo: true, messengerSetupTestId: id, pageId }
  });
  room.guideInbox = [sample('new', '67890'), sample('new', '12345', 'other'), sample('old')];
  assert.equal(evaluate('messengerTestComplete()'), false);
  room.guideInbox.unshift(sample('new'));
  assert.equal(evaluate('messengerTestComplete()'), true);
});

test('Daily Action retains each setup test in its own tab', () => {
  const groups = vm.runInNewContext(extract('isMessengerSetupSample', 'latestMessengerSetupTest') +
    extract('inboxGroups', 'renderDailyInbox') + '\ninboxGroups',
  { followupKinds: ['inquiry.followup_needed'], bookingStatus: () => '' });
  const sample = id => ({
    event_key: id, channel: 'facebook_messenger', details: {demo: true, messengerSetupTestId: id}
  });
  const patient = {event_key:'patient',kind:'inquiry.followup_needed'};
  const {activity, attention, setupTests} = groups([sample('new'), patient, sample('old')], new Map(), 'staff');
  assert.equal(activity.length, 1);
  assert.equal(attention[0], patient);
  assert.equal(setupTests.map(event => event.event_key).join(','), 'new,old');
});
