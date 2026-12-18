import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const workspace = await readFile(new URL('../assets/clinic.js', import.meta.url), 'utf8');
const functions = workspace.slice(workspace.indexOf('  function clinicServiceKey('),
  workspace.indexOf('  async function loadClinicFactSources('));
const changeDraft = vm.runInNewContext(functions + '\nclinicFactDraftChanges');
const field = (value = '', maxLength = 900) => ({ value, maxLength });
const proposal = (field, value) => ({ field, value });

test('fills the draft with only selected results without mutating any fields', () => {
  const address = field();
  const hours = field('Existing hours');
  const services = field('Standard cleaning: ₱1,500');
  const fields = new Map(Object.entries({ address, hours, services }));
  const draft = changeDraft([
    proposal('address', '12 Main Street'),
    proposal('services', 'Dental cleaning: ₱2,000'),
    proposal('services', 'Teeth whitening.'),
    proposal('services', 'Teeth whitening.'),
    proposal('providers', 'Provider detail'),
  ], fields);
  assert.equal(draft.changes.length, 2);
  assert.equal(draft.changes[0].value, '12 Main Street');
  assert.equal(draft.changes[1].value, 'Standard cleaning: ₱1,500\n• Teeth whitening');
  assert.equal(address.value, '');
  assert.equal(hours.value, 'Existing hours');
  assert.equal(services.value, 'Standard cleaning: ₱1,500');
});

test('requires one address and preserves fields when the proposed text exceeds the limit', () => {
  const hours = field('Existing hours', 20);
  const address = field('Original address');
  const rules = field('Message us here.');
  const draft = changeDraft([
    proposal('address', 'First address'), proposal('address', 'Second address'),
    proposal('hours', 'Daily, 9:00 AM to 6:00 PM'),
    proposal('bookingRules', 'Message us here.'), proposal('bookingRules', 'Bring an ID.'),
  ], new Map([['hours', hours], ['address', address], ['bookingRules', rules]]));
  assert.deepEqual([...draft.skipped.map(item => item.field)], ['hours', 'address']);
  assert.equal(draft.changes.length, 1);
  assert.equal(draft.changes[0].value, 'Message us here.\nBring an ID.');
  assert.equal(draft.changes[0].before, 'Message us here.');
});

test('welcome uses one required name, optional URLs, and opens channel setup while a draft is pending', async () => {
  const html = await readFile(new URL('../clinic/index.html', import.meta.url), 'utf8');
  const welcomeMarkup = html.match(/<form id="clinic-create-form"[\s\S]*?<\/form>/)[0];
  assert.equal([...welcomeMarkup.matchAll(/<input [^>]+\brequired\b/g)].length, 1);
  assert.match(welcomeMarkup, /name="clinicName"[^>]+required/);
  assert.match(welcomeMarkup, /name="websiteUrl"/);
  assert.match(welcomeMarkup, /name="mapsUrl"/);
  const submitCode = workspace.slice(workspace.indexOf('  function openClinicWelcome()'),
    workspace.indexOf("  byId('clinic-signout').addEventListener"));
  const validateCode = workspace.slice(workspace.indexOf('  function clinicSourceUrl('),
    workspace.indexOf('  function clinicFactDraftChanges('));
  let submit;
  const operations = [];
  const input = value => ({ value, setCustomValidity(message) { this.error = message; } });
  const fields = { clinicName: input(' Test Clinic '), websiteUrl: input('https://clinic.example.com'),
    mapsUrl: input('https://maps.app.goo.gl/Example') };
  const form = { elements: fields, querySelector: () => ({ disabled: false }),
    reportValidity: () => !Object.values(fields).some(field => field.error),
    addEventListener(_type, callback) { submit = callback; }, reset() {} };
  const dialog = { addEventListener() {}, close() { operations.push('welcome closed'); } };
  const nodes = new Map([['clinic-create-form', form], ['clinic-location', { value: 'location' }]]);
  const sourceCalls = [];
  const context = {
    URL, welcome: dialog, clinicFactReviewAvailable: true,
    state: { session: { user: {id: 'owner'} }, client: { rpc: async (name, args) => {
      sourceCalls.push([name, args]); operations.push('source links saved'); return { data: { revision: 1 } };
    } } },
    byId(id) { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
    timedRead: promise => promise,
    async request(path, options) {
      if (path === '/clinic/onboard') {
        assert.deepEqual(JSON.parse(options.body), { accountName: 'Test Clinic', locationName: 'Test Clinic' });
        operations.push('workspace created');
        return 'account';
      }
      assert.equal(path, '/clinic/locations?accountId=account');
      return [{ id: 'location' }];
    },
    prepareWelcomeDraft(locationId, revision) {
      assert.equal(locationId, 'location'); assert.equal(revision, 1); operations.push('draft requested');
    },
    async refreshAccounts() { operations.push('workspace loaded'); },
    switchWorkspaceView() {},
    openSetupJourney() { operations.push('channel choices opened'); },
    status() {}
  };
  vm.runInNewContext('let welcomeAccount, initialSelection;\n' + validateCode + submitCode, context);
  await submit({ preventDefault() {} });
  assert.deepEqual(operations, ['workspace created', 'source links saved', 'draft requested',
    'workspace loaded', 'welcome closed', 'channel choices opened']);
  assert.equal(sourceCalls[0][1].p_website_url, 'https://clinic.example.com/');
  assert.equal(sourceCalls[0][1].p_maps_url, 'https://maps.app.goo.gl/Example');
  operations.length = 0;
  fields.websiteUrl.value = fields.mapsUrl.value = '';
  await submit({ preventDefault() {} });
  assert.deepEqual(operations, ['workspace created', 'workspace loaded', 'welcome closed', 'channel choices opened']);
});
