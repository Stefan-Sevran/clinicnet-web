import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const file = process.env.EDEN_WORKSPACE_RECOVERY_SOURCE || new URL('../assets/clinic.js', import.meta.url);
const source = readFileSync(file, 'utf8');
const recovery = source.slice(source.indexOf('  function timedRead(work)'), source.indexOf('  async function request(path'));
const startup = source.slice(source.indexOf('  async function loadInitialSession()'), source.lastIndexOf('  void initializeWorkspace();'));

function fixture(run = {}) {
  const notices = [], errors = [], signedIn = [];
  const state = { generation: 1 };
  const windows = {};
  if (Object.hasOwn(run, 'early')) windows.edenClinicConfigRequest = Promise.resolve(run.early);
  const config = { ok: true, json: async () => ({ supabaseUrl: 'https://example.test', publishableKey: 'test' }) };
  let requests = 0, subscriptions = 0;
  windows.supabase = { createClient: () => ({ auth: {
    getSession: run.getSession || (async () => ({ data: { session: { user: { id: 'owner' } } } })),
    onAuthStateChange() { subscriptions++; }
  } }) };
  const context = {
    state, errors, window: windows, API: 'https://example.test', AbortSignal,
    status: message => notices.push(message),
    authenticated: session => signedIn.push(session),
    fetch: async () => { requests++; return run.fetch?.() ?? config; },
    setTimeout: (callback, delay) => setTimeout(callback, delay === 650 ? 0 : delay),
    clearTimeout
  };
  vm.createContext(context);
  vm.runInContext(`
    let workspaceLoadFailed, overviewLocation, staffEmailAvailable, messengerSetupAvailable,
      commentPilotPublishAvailable, legacyMessengerConnect;
    ${recovery}
    ${startup}
    showWorkspaceLoadError = error => errors.push(error);
  `, context);
  return { context, state, notices, errors, signedIn, requests: () => requests, subscriptions: () => subscriptions };
}

test('a failed head request reconnects and restores the session without showing an error', async () => {
  const f = fixture({ early: null });
  await f.context.loadInitialSession();
  assert.equal(f.requests(), 1);
  assert.equal(f.subscriptions(), 1);
  assert.equal(f.signedIn[0].user.id, 'owner');
  assert.equal(f.errors.length, 0);
  assert.deepEqual(f.notices, ['Reconnecting to your workspace…', 'Checking your sign-in…']);
});

test('startup reports a persistent failure after one retry', async () => {
  const f = fixture({ fetch: () => ({ ok: false, status: 503 }) });
  await f.context.loadInitialSession();
  assert.equal(f.requests(), 2);
  assert.equal(f.errors[0]?.status, 503);
  assert.equal(f.subscriptions(), 0);
});

test('a workspace read recovers from a transient error and leaves permission errors alone', async () => {
  const f = fixture();
  let reads = 0;
  await f.context.workspaceLoad(1, async () => {
    if (++reads === 1) throw Object.assign(Error('Service unavailable'), { status: 503 });
  });
  assert.equal(reads, 2);
  assert.equal(f.errors.length, 0);
  reads = 0;
  await assert.rejects(f.context.workspaceLoad(1, async () => {
    reads++;
    throw Object.assign(Error('Denied'), { status: 403 });
  }), { status: 403 });
  assert.equal(reads, 1);
});

test('a retry never runs after the user changes workspace', async () => {
  const f = fixture();
  let reads = 0;
  f.context.status = () => { f.state.generation++; };
  await f.context.workspaceLoad(1, async () => {
    reads++;
    throw Object.assign(Error('Timed out'), { code: 'WORKSPACE_READ_TIMEOUT' });
  });
  assert.equal(reads, 1);
  assert.equal(f.errors.length, 0);
});
