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
