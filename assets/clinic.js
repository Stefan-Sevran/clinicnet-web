(() => {
  'use strict';
  const API = window.edenClinicApi || 'https://eden-webhook-ixdd.onrender.com';
  const setupOrigin = 'https://voice-demo.clinicnet-web.pages.dev';
  const byId = id => document.getElementById(id);
  const state = { client: null, session: null, accounts: [], locations: [], connections: [], followups: new Map(), generation: 0 };
  const messengerStorageKey = 'eden-messenger-oauth';
  const googleStorageKey = 'eden-google-calendar-oauth';
  const ownerSetupKey = 'eden-messenger-details';
  const ownerSetupLifetime = 30 * 60 * 1000;
  const workspaceId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const query = new URLSearchParams(location.search);
  const channels = new Set(['website_chat', 'facebook_messenger', 'ai_phone']);
  const invitationKey = 'eden-workspace-invite';
  const invitationMatch = /^#clinic-invite=([a-f0-9]{64})$/.exec(location.hash);
  let pendingInvite = invitationMatch?.[1] || sessionStorage.getItem(invitationKey);
  if (invitationMatch) {
    sessionStorage.setItem(invitationKey, pendingInvite);
    history.replaceState(null, '', location.pathname + location.search);
  }
  const hashChannel = location.hash === '#clinic-messenger-guide' ? 'facebook_messenger' :
    /^#clinic-channel-([a-z_]+)$/.exec(location.hash)?.[1];
  let initialSelection = {
    accountId: query.get('account'), locationId: query.get('location'), channel: query.get('setup') || hashChannel
  };
  const requestedView = query.get('view');
  let openRequestedReport = requestedView === 'revenue' || query.has('report') || location.hash === '#clinic-rescue';
  let workspaceView = ['daily','profile','settings'].includes(requestedView) ? requestedView : openRequestedReport ? 'daily' : 'setup';
  let overviewLocation;
  const testReturnId = query.get('messengerTest');
  const testReturn = /^[a-zA-Z0-9_-]{16}$/.test(testReturnId || '') ? {
    testId: testReturnId, accountId: query.get('account'), locationId: query.get('location')
  } : null;
  let messengerReturn = query.get('state')?.startsWith('eden-messenger.') ? {
    state: query.get('state'), code: query.get('code')
  } : null;
  let googleReturn = window.edenClinicPreview && query.get('state')?.startsWith('eden-google.') ? {
    state: query.get('state'), code: query.get('code')
  } : null;
  let googleSelection;
  if (messengerReturn || googleReturn) history.replaceState(null, '', location.pathname);
  let ownerSetup = receiveOwnerSetup();
  let importedLocation;
  let messengerSetupAvailable = false;
  let commentPilotPublishAvailable = false;
  let legacyMessengerConnect = null;
  let messengerSetups = [];
  let guideLocation;
  let guideInbox = [];
  let setupTest;
  let checkingTest = false;
  const guide = byId('clinic-messenger-guide');
  const messengerStepList = byId('clinic-messenger-steps');
  const messengerSteps = [...messengerStepList.children];
  let messengerPageChoice = null;
  const factsForm = byId('clinic-messenger-facts');
  const workspaceHero = document.querySelector('.clinic-hero');
  const heroAction = byId('clinic-hero-action');
  const alertEmailForm = byId('clinic-alert-email-form') || document.createElement('form');
  if (!alertEmailForm.id) {
    alertEmailForm.id = 'clinic-alert-email-form';
    alertEmailForm.className = 'clinic-form';
    alertEmailForm.hidden = true;
    alertEmailForm.innerHTML = '<label>Staff alert email<input id="clinic-alert-email" type="email" placeholder="frontdesk@example.com"></label><button type="submit">Save email</button><p id="clinic-alert-email-status" role="status"></p>';
    byId('clinic-dashboard').append(alertEmailForm);
  }
  const alertEmailInput = byId('clinic-alert-email');
  const alertEmailStatus = byId('clinic-alert-email-status');
  const pearlPilotLink = document.createElement('a');
  pearlPilotLink.href = '/pearlsmile-cebu/?workspace-pilot=1#pearlsmile-reception-chat-2026';
  pearlPilotLink.textContent = 'Open PearlSmile chat pilot';
  pearlPilotLink.hidden = true;
  byId('clinic-inbox').before(pearlPilotLink);
  const pearlCalendarPilotLink = document.createElement('a');
  pearlCalendarPilotLink.href = '/pearlsmile-cebu/?calendar-pilot=1#pearlsmile-reception-chat-2026';
  pearlCalendarPilotLink.textContent = 'Test PearlSmile calendar booking';
  pearlCalendarPilotLink.hidden = true;
  byId('clinic-inbox').before(pearlCalendarPilotLink);
  const pearlPatientPilot = document.createElement('div');
  pearlPatientPilot.hidden = true;
  const pearlPatientLinkButton = document.createElement('button');
  pearlPatientLinkButton.type = 'button';
  pearlPatientLinkButton.className = 'clinic-secondary';
  pearlPatientLinkButton.textContent = 'Create patient test link';
  const pearlPatientLinkField = document.createElement('input');
  pearlPatientLinkField.type = 'url';
  pearlPatientLinkField.readOnly = true;
  pearlPatientLinkField.hidden = true;
  pearlPatientLinkField.setAttribute('aria-label', 'Patient test link');
  const pearlPatientLinkStatus = document.createElement('p');
  pearlPatientLinkStatus.setAttribute('role', 'status');
  pearlPatientPilot.append(pearlPatientLinkButton, pearlPatientLinkField, pearlPatientLinkStatus);
  byId('clinic-inbox').before(pearlPatientPilot);
  pearlPatientLinkButton.addEventListener('click', async () => {
    pearlPatientLinkButton.disabled = true;
    pearlPatientLinkField.hidden = true;
    pearlPatientLinkStatus.textContent = '';
    const generation = state.generation;
    try {
      const { token } = await request('/clinic/pilots/pearlsmile/patient-link', { method: 'POST' });
      if (!token || generation !== state.generation) return;
      const url = new URL('/pearlsmile-cebu/?calendar-pilot=1&patient=1', location.origin);
      url.hash = 'patient-link=' + token;
      pearlPatientLinkField.value = url.href;
      pearlPatientLinkField.hidden = false;
      pearlPatientLinkField.focus();
      pearlPatientLinkField.select();
      pearlPatientLinkStatus.textContent = 'Copy this link into an incognito window. It expires in one hour and books one fictional consultation.';
    } catch (error) {
      if (generation === state.generation) pearlPatientLinkStatus.textContent = error.message;
    } finally {
      pearlPatientLinkButton.disabled = false;
    }
  });
  const commentPilotPanel = document.createElement('section');
  commentPilotPanel.className = 'clinic-events';
  commentPilotPanel.hidden = true;
  byId('clinic-inbox').before(commentPilotPanel);
  const daily = byId('clinic-daily');
  const addBookingButton = byId('clinic-add-booking');
  const addBookingForm = byId('clinic-add-booking-form');
  const addBookingClose = byId('clinic-add-booking-close');
  const addBookingFeedback = byId('clinic-add-booking-feedback');
  const addBookingResult = byId('clinic-add-booking-result');
  let manualBooking;
  const inboxFilters = [...daily.querySelectorAll('[data-filter]')];
  let dailyEvents = [];
  let inboxFilter = requestedView === 'daily' && query.get('inbox') === 'booked' ? 'booked' : 'all';
  const inboxPageSize = 5;
  let inboxPage = 0;
  let inboxLocation;
  for (const button of inboxFilters) {
    button.addEventListener('click', () => {
      inboxFilter = button.dataset.filter;
      inboxPage = 0;
      renderDailyInbox();
    });
  }
  let canManageClinic = false;
  let clinicTeam = new Map();
  let clinicTeamAvailable = true;
  let isClinicOwner = false;
  let acceptingInvite;
  let staffEmailAvailable = false;
  let backgroundRefresh = false;
  let lastInboxPoll = 0;
  let alertScope;
  let observedAlerts = new Set();
  let workspaceAttentionCount = 0;
  let supportAlertCount = 0;
  let askEden;
  let supportAlertRequest = 0;
  let alertAudio;
  let clinicFactsRequest;
  let loadedGeneration = -1;
  let workspaceLoadFailed = false;
  let reconnecting;
  let initializing;
  let rejectedAccessToken;
  let hiddenAt = document.hidden ? Date.now() : null;
  let inboxSignature;
  let publishedWebsite = false;
  let clinicVisits = new Map();
  let visitRecordsAvailable = false;

  const setupChannelLabels = { website_chat: 'Website Chat', facebook_messenger: 'Facebook Messenger', ai_phone: 'AI Phone' };
  const bookingSourceLabels = { ...setupChannelLabels, staff_booking: 'Booked by staff' };
  const channelNav = byId('clinic-channel-setup');
  workspaceHero.after(channelNav);
  const channelSteps = createChannelSteps();
  const workspaceViews = createWorkspaceViews();
  let operationsAvailable = false;
  switchWorkspaceView(workspaceView);
  const followupKinds = ['call.followup_needed', 'booking.requested', 'inquiry.followup_needed'];
  const show = (id, visible) => { byId(id).hidden = !visible; };
  const status = (message, kind = 'info', workspaceReady = false) => {
    const feedback = byId('clinic-status');
    feedback.textContent = message;
    feedback.dataset.kind = kind;
    feedback.dataset.workspaceReady = String(workspaceReady);
  };
  const empty = (container, message) => {
    container.replaceChildren();
    const p = document.createElement('p');
    p.className = 'clinic-empty';
    p.textContent = message;
    container.append(p);
  };
  const selectOptions = (select, rows, selected, label) => {
    select.replaceChildren();
    for (const row of rows) select.add(new Option(row[label], row.id));
    if (rows.some(row => row.id === selected)) select.value = selected;
  };

  function timedRead(work) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(Error('The workspace request timed out.'), {
        code: 'WORKSPACE_READ_TIMEOUT'
      })), 15000);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  function isTemporaryWorkspaceError(error) {
    return error?.code === 'WORKSPACE_READ_TIMEOUT' ||
      [408, 500, 502, 503, 504].includes(error?.status) ||
      ['AbortError', 'TimeoutError', 'AuthRetryableFetchError'].includes(error?.name) ||
      /failed to fetch|fetch failed|networkerror|network request failed|^load failed$/i.test(error?.message || '');
  }

  async function retryWorkspaceRead(work, current = () => true) {
    try {
      return await work();
    } catch (error) {
      if (!current()) return;
      if (!isTemporaryWorkspaceError(error)) throw error;
      status('Reconnecting to your workspace…');
      await new Promise(resolve => setTimeout(resolve, 650));
      if (current()) return work();
    }
  }

  function showWorkspaceLoadError(error, retry = () => recoverWorkspace(true)) {
    workspaceLoadFailed = true;
    const message = error.status === 401
      ? 'Your session could not be verified. Try reconnecting to the workspace.'
      : 'Could not load the clinic. Check your connection and retry.';
    status(message, 'error');
    if (!overviewLocation) byId('clinic-overview-revenue').textContent = 'Clinic details are unavailable.';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'clinic-invite-switch';
    button.textContent = 'Retry workspace';
    button.onclick = retry;
    byId('clinic-status').append(button);
  }

  async function workspaceLoad(generation, work) {
    try {
      await retryWorkspaceRead(work, () => generation === state.generation);
      if (generation === state.generation) workspaceLoadFailed = false;
    } catch (error) {
      if (generation !== state.generation) return;
      showWorkspaceLoadError(error);
      throw error;
    }
  }

  async function request(path, options = {}) {
    if (!state.session?.access_token) throw Error('Please sign in again.');
    const accessToken = state.session.access_token;
    const read = !options.method || options.method === 'GET';
    const response = await fetch(API + path, {
      ...(read && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(15000) } : {}),
      ...options,
      headers: { Authorization: 'Bearer ' + accessToken,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}) }
    });
    if (!response.ok) {
      if (response.status === 401) {
        if (read && state.session?.access_token === accessToken) rejectedAccessToken = accessToken;
        const error = Error('Your session could not be verified. Refresh the workspace and try again.');
        error.status = 401;
        throw error;
      }
      if (response.status === 403) throw Error('This account does not permit that action.');
      if (path === '/clinic/messenger/choose-page' || path === '/clinic/messenger/activate') {
        const result = await response.json().catch(() => ({}));
        throw Error(result.message || 'Messenger setup could not continue. Try again.');
      }
      if (path === '/clinic/messenger/finish' && response.status === 422) {
        throw Error('Facebook did not grant access to the Page for this location. Sign in with a profile that manages the Page, then select it under Edit settings.');
      }
      if (path === '/clinic/messenger/finish' && response.status === 409) {
        throw Error('That Facebook Page or clinic location already has a Messenger connection. Open the workspace that manages it.');
      }
      if (path.startsWith('/clinic/comment-replies')) {
        if (response.status === 409) throw Error('The comment or draft changed. Refresh and review it again.');
        if (response.status === 404) throw Error('This comment draft is no longer available.');
        throw Error('The request could not be confirmed. Check the draft status and Facebook before posting again.');
      }
      if (response.status === 409) {
        const error = Error(path === '/clinic/followups' ?
          'This inquiry changed. Review its current state before trying again.' :
          'That channel has already been requested.');
        error.status = 409;
        throw error;
      }
      throw Object.assign(Error('Workspace request failed (' + response.status + '). Please retry.'), {
        status: response.status
      });
    }
    return response.json();
  }

  function refreshAccounts(preferred, preferredLocation) {
    const generation = ++state.generation;
    return workspaceLoad(generation, () => loadAccounts(preferred, preferredLocation, generation));
  }

  async function loadAccounts(preferred, preferredLocation, generation) {
    const accounts = await timedRead(request('/clinic/accounts'));
    if (generation !== state.generation) return;
    const operatorPanel = workspaceViews.operatorPanel;
    operatorPanel.replaceChildren();
    operatorPanel.hidden = true;
    operationsAvailable = false;
    let hasOperations = false;
    if (typeof ClinicOperations !== 'undefined') {
      const content = document.createElement('div');
      try {
        hasOperations = await timedRead(ClinicOperations.operators(state.client,content));
        if (generation !== state.generation) return;
        operationsAvailable = true;
        operatorPanel.replaceChildren(...content.childNodes);
        operatorPanel.hidden = !hasOperations;
      } catch { if (generation !== state.generation) return; }
    }
    state.accounts = accounts;
    show('clinic-create', accounts.length === 0 && !hasOperations);
    show('clinic-dashboard', accounts.length > 0);
    document.querySelector('.clinic-view-switch').hidden = !accounts.length;
    byId('clinic-open-settings').hidden = !accounts.length;
    updateHeroAction();
    if (!accounts.length) return status(hasOperations ? 'Choose an approved Eden workspace below.' : 'You are signed in. Create your first workspace.');
    selectOptions(byId('clinic-account'), accounts, preferred || byId('clinic-account').value, 'name');
    await loadLocations(preferredLocation, generation);
  }

  function refreshLocations(preferredLocation) {
    const generation = ++state.generation;
    return workspaceLoad(generation, () => loadLocations(preferredLocation, generation));
  }

  async function loadLocations(preferredLocation, generation) {
    const accountId = byId('clinic-account').value;
    if (!accountId) return;
    guide.hidden = true;
    hideChannelSetup();
    if (alertEmailForm) alertEmailForm.hidden = true;
    const [locations, membership, setups] = await timedRead(Promise.all([
      request('/clinic/locations?accountId=' + encodeURIComponent(accountId)),
      state.client.from('clinic_memberships').select('role')
       -open-daily', complete);
    if (canSend) {
      byId('clinic-messenger-test-message').value = setupTest.message;
      if (chatUrl) byId('clinic-messenger-test-page').href = chatUrl;
      if (setup.pageUrl) {
        byId('clinic-messenger-find-page').href = setup.pageUrl;
        byId('clinic-messenger-reopen-page').href = setup.pageUrl;
      }
    }
  }

  factsForm.addEventListener('submit', async event => {
    event.preventDefault();
    const setup = selectedMessengerGuide();
    if (!setup) return;
    const facts = Object.fromEntries(new FormData(factsForm));
    const imported = importedLocation === setup.locationId ? ownerSetupFor(setup) : null;
    const userId = state.session?.user?.id;
    const isCurrentLocation = () => state.session?.user?.id === userId &&
      selectedMessengerGuide()?.accountId === setup.accountId &&
      selectedMessengerGuide()?.locationId === setup.locationId;
    const fields = [...factsForm.elements];
    fields.forEach(field => { field.disabled = true; });
    try {
      const { accountId, locationId } = setup;
      const saved = await request('/clinic/messenger/facts', {
        method: 'POST', body: JSON.stringify({ accountId, locationId, facts })
      });
      if (!isCurrentLocation()) return;
      if (imported && ownerSetup === imported) clearOwnerSetup();
      selectedMessengerGuide().facts = saved.facts;
      clinicFactsRequest = undefined;
      renderChannels();
      renderMessengerGuide({ resetFacts: true });
      if (setup.selfService && setup.selfServiceStatus !== 'connected') {
        const step = messengerOnboardingStep(setup);
        messengerGuideStatus(step === 2 ? 'Clinic details saved. Connect your Facebook Page next.' : 'Clinic details saved.', 'success');
        byId(step === 2 ? 'clinic-messenger-connect' : step === 3 ? 'clinic-messenger-start-test' : 'clinic-messenger-activate').focus();
        return;
      }
      messengerGuideStatus('Clinic facts saved for Messenger.', 'success');
      const connection = state.connections.find(row => row.channel === 'facebook_messenger');
      byId(['verifying', 'connected'].includes(connection?.status) ? 'clinic-messenger-test-help' : 'clinic-messenger-connect').focus();
    } catch (error) {
      if (isCurrentLocation()) messengerGuideStatus(error.message, 'error');
    } finally { fields.forEach(field => { field.disabled = false; }); }
  });

  byId('clinic-messenger-use-import').addEventListener('click', () => {
    const setup = selectedMessengerGuide();
    const draft = ownerSetupFor(setup);
    if (!draft) {
      renderMessengerGuide();
      messengerGuideStatus('Open Messenger from the website setup to review saved clinic details.');
      return;
    }
    importedLocation = setup.locationId;
    const facts = { ...draft.facts };
    // Hours and services can be refreshed from the website. Keep channel-specific choices.
    for (const name of ['address', 'bookingRules', 'language', 'bookingMode']) {
      if (setup.facts?.[name]) facts[name] = setup.facts[name];
    }
    facts.hours ||= setup.facts?.hours || '';
    fillMessengerFacts(facts);
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.querySelector('textarea').focus();
  });
  byId('clinic-messenger-dismiss-import').addEventListener('click', () => {
    clearOwnerSetup();
    renderMessengerGuide();
  });

  byId('clinic-messenger-profile-facts').addEventListener('click', () => {
    switchWorkspaceView('profile',true);
    focusProfileControl(byId('clinic-approved-facts').querySelector('textarea') || byId('clinic-profile-title'));
  });

  byId('clinic-messenger-edit-facts').addEventListener('click', () => {
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.elements.language.focus();
  });
  byId('clinic-messenger-cancel-facts').addEventListener('click', () => {
    importedLocation = null;
    renderMessengerGuide({ resetFacts: true });
    const edit = byId('clinic-messenger-edit-facts');
    const importButton = byId('clinic-messenger-use-import');
    (edit.hidden ? (importButton.closest('[hidden]') ? factsForm.querySelector('textarea') : importButton) : edit).focus();
  });
  byId('clinic-messenger-connect').addEventListener('click', event => {
    const setup = selectedMessengerGuide();
    if (setup?.selfService ? hasMessengerFacts(setup.facts) : setup?.facts) startMessenger(event.currentTarget, setup);
  });
  function renderMessengerPageChoice(setup) {
    const pending = messengerPageChoice;
    const form = byId('clinic-messenger-page-choice');
    form.hidden = !pending || pending.accountId !== setup.accountId || pending.locationId !== setup.locationId ||
      pending.userId !== state.session?.user?.id;
    if (form.hidden || form.dataset.choice === pending.choiceId) return;
    form.dataset.choice = pending.choiceId;
    const label = document.createElement('label');
    label.textContent = 'Facebook Page';
    const select = document.createElement('select');
    select.required = true;
    select.append(new Option('Choose your clinic’s Page', ''));
    for (const page of pending.pages) select.append(new Option(page.name, page.id));
    label.append(select);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Connect selected Page';
    const back = channelButton('Use a different Facebook sign-in', () => {
      messengerPageChoice = null;
      renderMessengerGuide();
      byId('clinic-messenger-connect').focus();
    }, true);
    form.replaceChildren(label, submit, back);
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.hidden || submit.disabled) return;
      submit.disabled = select.disabled = back.disabled = true;
      const { accountId, locationId, userId, choiceId } = pending;
      const isCurrent = () => state.session?.user?.id === userId &&
        byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
      try {
        await request('/clinic/messenger/choose-page', {
          method: 'POST', body: JSON.stringify({ accountId, locationId, choiceId, pageId: select.value })
        });
        if (!isCurrent()) return;
        messengerPageChoice = null;
        await refreshAccounts(accountId, locationId);
        if (isCurrent()) {
          focusSetupChannel({ accountId, locationId, channel:'facebook_messenger' });
          messengerGuideStatus('Page connected. Send a private test message to continue.', 'success');
          byId('clinic-messenger-start-test').focus();
        }
      } catch (error) {
        if (isCurrent()) messengerGuideStatus(error.message, 'error');
      } finally { submit.disabled = select.disabled = back.disabled = false; }
    };
  }

  async function activateMessengerReplies(button) {
    const setup = selectedMessengerGuide();
    if (!setup?.selfService || !setup.testPassed || !hasMessengerFacts(setup.facts)) return;
    const { accountId, locationId } = setup;
    const userId = state.session.user.id;
    const isCurrent = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    button.disabled = true;
    try {
      await request('/clinic/messenger/activate', {
        method:'POST', body:JSON.stringify({ accountId, locationId })
      });
      if (!isCurrent()) return;
      await refreshAccounts(accountId, locationId);
      if (isCurrent()) {
        focusSetupChannel({ accountId, locationId, channel:'facebook_messenger' });
        messengerGuideStatus('Patient replies are on.', 'success');
      }
    } catch (error) {
      if (isCurrent()) messengerGuideStatus(error.message, 'error');
    } finally { button.disabled = false; }
  }

  byId('clinic-messenger-activate').addEventListener('click', event => activateMessengerReplies(event.currentTarget));

  async function startSetupTest(event) {
    const setup = selectedMessengerGuide();
    if (!setup || (setup.selfService && !hasMessengerFacts(setup.facts))) return;
    const button = event.currentTarget;
    button.disabled = true;
    messengerGuideStatus();
    try {
      const { accountId, locationId } = setup;
      const test = await request('/clinic/messenger/test', {
        method: 'POST', body: JSON.stringify({ accountId, locationId })
      });
      if (selectedMessengerGuide()?.locationId !== locationId) return;
      setupTest = test;
      byId('clinic-messenger-test-recovery').open = false;
      byId('clinic-messenger-test-instructions').open = false;
      renderMessengerGuide();
      const chat = byId('clinic-messenger-test-page');
      if (chat.hidden) {
        const instructions = byId('clinic-messenger-test-instructions');
        instructions.open = true;
        byId('clinic-messenger-copy-test').focus();
      } else chat.focus();
    } catch (error) {
      if (selectedMessengerGuide()?.locationId === setup.locationId) messengerGuideStatus(error.message, 'error');
    } finally { button.disabled = false; }
  }
  byId('clinic-messenger-start-test').addEventListener('click', startSetupTest);
  byId('clinic-messenger-restart-test').addEventListener('click', startSetupTest);
  async function copySetupMessage() {
    const attempt = setupTest;
    if (!attempt?.message || attempt.expiresAt <= Date.now()) {
      renderMessengerGuide();
      return false;
    }
    const field = byId('clinic-messenger-test-message');
    try {
      await navigator.clipboard.writeText(attempt.message);
      if (attempt !== setupTest || guide.hidden) return false;
      return true;
    } catch {
      if (attempt === setupTest && !guide.hidden) {
        byId('clinic-messenger-test-instructions').open = true;
        field.focus();
        field.select();
        messengerGuideStatus('Copy the selected test message and paste it into the clinic’s Messenger chat.');
      }
      return false;
    }
  }
  byId('clinic-messenger-copy-test').addEventListener('click', async () => {
    if (await copySetupMessage()) messengerGuideStatus('Test message copied.', 'success');
  });
  byId('clinic-messenger-find-page').addEventListener('click', () => {
    if (!setupTest?.message) return;
    setupTest.opened = true;
    renderMessengerGuide();
    byId('clinic-messenger-check-test').focus();
  });
  byId('clinic-messenger-test-page').addEventListener('click', event => {
    if (!setupTest?.message || setupTest.expiresAt <= Date.now()) {
      event.preventDefault();
      renderMessengerGuide();
      return;
    }
    setupTest.opened = true;
    messengerGuideStatus();
    renderMessengerGuide();
    byId('clinic-messenger-check-test').focus();
    void copySetupMessage().then(copied => {
      if (copied) messengerGuideStatus('Copied. Paste the test message into the clinic’s Messenger chat and press Send.', 'success');
    });
  });
  async function checkSetupReply() {
    const attempt = setupTest;
    if ((!attempt?.opened && !receivedSetupTest()) || guide.hidden || checkingTest || messengerTestComplete()) return;
    const button = byId('clinic-messenger-check-test');
    checkingTest = true;
    button.disabled = true;
    button.textContent = 'Checking…';
    try {
      const setup = selectedMessengerGuide();
      if (setup?.selfService) {
        const updated = await request('/clinic/messenger/setups?accountId=' + encodeURIComponent(setup.accountId));
        if (selectedMessengerGuide() !== setup) return;
        const selected = updated.find(item => item.locationId === setup.locationId && item.selfService);
        if (selected) Object.assign(setup, selected);
        renderMessengerGuide();
      }
      await refreshActivity(true);
      if (attempt !== setupTest || guide.hidden) return;
      if (messengerTestComplete()) {
        messengerGuideStatus();
        if (document.activeElement === document.body || document.activeElement === button) {
          byId(setup?.selfService && setup.selfServiceStatus !== 'connected' ? 'clinic-messenger-activate' : 'clinic-messenger-test-help').focus();
        }
      } else {
        messengerGuideStatus(receivedSetupTest() || (attempt?.expiresAt && attempt.expiresAt <= Date.now()) ? '' :
          'Still waiting for the test reply. If you’ve sent the message, give it a few seconds and check again.');
      }
    } catch (error) {
      if (attempt === setupTest && !guide.hidden) messengerGuideStatus(error.message, 'error');
    } finally {
      checkingTest = false;
      button.disabled = false;
      button.textContent = 'Check for reply';
    }
  }
  byId('clinic-messenger-check-test').addEventListener('click', checkSetupReply);
  window.addEventListener('focus', checkSetupReply);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkSetupReply();
  });
  function openDailyWork() {
    switchWorkspaceView('daily', true);
    byId('clinic-inbox-title').focus();
  }
  byId('clinic-messenger-open-daily').addEventListener('click', openDailyWork);
  byId('clinic-messenger-view-booking-test').addEventListener('click', () => openInboxFilter('tests'));
  heroAction.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const destination = heroAction.getAttribute('href');
    if (destination === '#clinic-create') {
      byId('clinic-create-form').querySelector('input').focus();
    } else if (destination === '/clinic/?view=daily') {
      openDailyWork();
    } else {
      switchWorkspaceView('setup', true);
      channelSteps.find(step => step.link.dataset.connected !== 'true')?.link.click();
    }
  });

  function createChannelSteps() {
    const list = byId('clinic-channels');
    const steps = Object.entries(setupChannelLabels).map(([channel, name]) => {
      const panel = document.createElement('details');
      panel.id = 'clinic-channel-' + channel;
      panel.className = 'clinic-panel clinic-channel-detail';
      panel.hidden = true;
      const heading = document.createElement('summary');
      heading.textContent = name;
      const body = document.createElement('div');
      const feedback = document.createElement('p');
      feedback.className = 'clinic-channel-feedback';
      feedback.setAttribute('role', 'status');
      panel.append(heading, body, feedback);
      if (channel === 'facebook_messenger') panel.append(guide);

      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#' + panel.id;
      const marker = document.createElement('span');
      marker.className = 'clinic-channel-marker';
      marker.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = name;
      const badge = document.createElement('small');
      badge.className = 'clinic-connect-stage';
      const action = document.createElement('span');
      action.className = 'clinic-connect-link-action';
      const updated = document.createElement('small');
      updated.className = 'clinic-connection-updated';
      updated.hidden = true;
      copy.append(title, badge, updated);
      link.append(marker, copy, action);
      item.append(link);
      list.append(item);
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        panel.open = true;
        heading.focus({ preventScroll: true });
        panel.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      });
      panel.addEventListener('toggle', () => {
        if (panel.open) link.setAttribute('aria-current','true');
        else link.removeAttribute('aria-current');
      });
      return { channel, panel, heading, body, link, marker, badge, actionistener('submit', async event => {
    event.preventDefault();
    const setup = selectedMessengerGuide();
    if (!setup) return;
    const facts = Object.fromEntries(new FormData(factsForm));
    const imported = importedLocation === setup.locationId ? ownerSetupFor(setup) : null;
    const userId = state.session?.user?.id;
    const isCurrentLocation = () => state.session?.user?.id === userId &&
      selectedMessengerGuide()?.accountId === setup.accountId &&
      selectedMessengerGuide()?.locationId === setup.locationId;
    const fields = [...factsForm.elements];
    fields.forEach(field => { field.disabled = true; });
    try {
      const { accountId, locationId } = setup;
      const saved = await request('/clinic/messenger/facts', {
        method: 'POST', body: JSON.stringify({ accountId, locationId, facts })
      });
      if (!isCurrentLocation()) return;
      if (imported && ownerSetup === imported) clearOwnerSetup();
      selectedMessengerGuide().facts = saved.facts;
      clinicFactsRequest = undefined;
      renderChannels();
      renderMessengerGuide({ resetFacts: true });
      if (setup.selfService && setup.selfServiceStatus !== 'connected') {
        const step = messengerOnboardingStep(setup);
        messengerGuideStatus(step === 2 ? 'Clinic details saved. Connect your Facebook Page next.' : 'Clinic details saved.', 'success');
        byId(step === 2 ? 'clinic-messenger-connect' : step === 3 ? 'clinic-messenger-start-test' : 'clinic-messenger-activate').focus();
        return;
      }
      messengerGuideStatus('Clinic facts saved for Messenger.', 'success');
      const connection = state.connections.find(row => row.channel === 'facebook_messenger');
      byId(['verifying', 'connected'].includes(connection?.status) ? 'clinic-messenger-test-help' : 'clinic-messenger-connect').focus();
    } catch (error) {
      if (isCurrentLocation()) messengerGuideStatus(error.message, 'error');
    } finally { fields.forEach(field => { field.disabled = false; }); }
  });

  byId('clinic-messenger-use-import').addEventListener('click', () => {
    const setup = selectedMessengerGuide();
    const draft = ownerSetupFor(setup);
    if (!draft) {
      renderMessengerGuide();
      messengerGuideStatus('Open Messenger from the website setup to review saved clinic details.');
      return;
    }
    importedLocation = setup.locationId;
    const facts = { ...draft.facts };
    // Hours and services can be refreshed from the website. Keep channel-specific choices.
    for (const name of ['address', 'bookingRules', 'language', 'bookingMode']) {
      if (setup.facts?.[name]) facts[name] = setup.facts[name];
    }
    facts.hours ||= setup.facts?.hours || '';
    fillMessengerFacts(facts);
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.querySelector('textarea').focus();
  });
  byId('clinic-messenger-dismiss-import').addEventListener('click', () => {
    clearOwnerSetup();
    renderMessengerGuide();
  });

  byId('clinic-messenger-profile-facts').addEventListener('click', () => {
    switchWorkspaceView('profile',true);
    focusProfileControl(byId('clinic-approved-facts').querySelector('textarea') || byId('clinic-profile-title'));
  });

  byId('clinic-messenger-edit-facts').addEventListener('click', () => {
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.elements.language.focus();
  });
  byId('clinic-messenger-cancel-facts').addEventListener('click', () => {
    importedLocation = null;
    renderMessengerGuide({ resetFacts: true });
    const edit = byId('clinic-messenger-edit-facts');
    const importButton = byId('clinic-messenger-use-import');
    (edit.hidden ? (importButton.closest('[hidden]') ? factsForm.querySelector('textarea') : importButton) : edit).focus();
  });
  byId('clinic-messenger-connect').addEventListener('click', event => {
    const setup = selectedMessengerGuide();
    if (setup?.selfService ? hasMessengerFacts(setup.facts) : setup?.facts) startMessenger(event.currentTarget, setup);
  });
  function renderMessengerPageChoice(setup) {
    const pending = messengerPageChoice;
    const form = byId('clinic-messenger-page-choice');
    form.hidden = !pending || pending.accountId !== setup.accountId || pending.locationId !== setup.locationId ||
      pending.userId !== state.session?.user?.id;
    if (form.hidden || form.dataset.choice === pending.choiceId) return;
    form.dataset.choice = pending.choiceId;
    const label = document.createElement('label');
    label.textContent = 'Facebook Page';
    const select = document.createElement('select');
    select.required = true;
    select.append(new Option('Choose your clinic’s Page', ''));
    for (const page of pending.pages) select.append(new Option(page.name, page.id));
    label.append(select);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Connect selected Page';
    const back = channelButton('Use a different Facebook sign-in', () => {
      messengerPageChoice = null;
      renderMessengerGuide();
      byId('clinic-messenger-connect').focus();
    }, true);
    form.replaceChildren(label, submit, back);
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.hidden || submit.disabled) return;
      submit.disabled = select.disabled = back.disabled = true;
      const { accountId, locationId, userId, choiceId } = pending;
      const isCurrent = () => state.session?.user?.id === userId &&
        byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
      try {
        await request('/clinic/messenger/choose-page', {
          method: 'POST', body: JSON.stringify({ accountId, locationId, choiceId, pageId: select.value })
        });
        if (!isCurrent()) return;
        messengerPageChoice = null;
        await refreshAccounts(accountId, locationId);
        if (isCurrent()) {
          focusSetupChannel({ accountId, locationId, channel:'facebook_messenger' });
          messengerGuideStatus('Page connected. Send a private test message to continue.', 'success');
          byId('clinic-messenger-start-test').focus();
        }
      } catch (error) {
        if (isCurrent()) messengerGuideStatus(error.message, 'error');
      } finally { submit.disabled = select.disabled = back.disabled = false; }
    };
  }

  async function activateMessengerReplies(button) {
    const setup = selectedMessengerGuide();
    if (!setup?.selfService || !setup.testPassed || !hasMessengerFacts(setup.facts)) return;
    const { accountId, locationId } = setup;
    const userId = state.session.user.id;
    const isCurrent = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    button.disabled = true;
    try {
      await request('/clinic/messenger/activate', {
        method:'POST', body:JSON.stringify({ accountId, locationId })
      });
      if (!isCurrent()) return;
      await refreshAccounts(accountId, locationId);
      if (isCurrent()) {
        focusSetupChannel({ accountId, locationId, channel:'facebook_messenger' });
        messengerGuideStatus('Patient replies are on.', 'success');
      }
    } catch (error) {
      if (isCurrent()) messengerGuideStatus(error.message, 'error');
    } finally { button.disabled = false; }
  }

  byId('clinic-messenger-activate').addEventListener('click', event => activateMessengerReplies(event.currentTarget));

  async function startSetupTest(event) {
    const setup = selectedMessengerGuide();
    if (!setup || (setup.selfService && !hasMessengerFacts(setup.facts))) return;
    const button = event.currentTarget;
    button.disabled = true;
    messengerGuideStatus();
    try {
      const { accountId, locationId } = setup;
      const test = await request('/clinic/messenger/test', {
        method: 'POST', body: JSON.stringify({ accountId, locationId })
      });
      if (selectedMessengerGuide()?.locationId !== locationId) return;
      setupTest = test;
      byId('clinic-messenger-test-recovery').open = false;
      byId('clinic-messenger-test-instructions').open = false;
      renderMessengerGuide();
      const chat = byId('clinic-messenger-test-page');
      if (chat.hidden) {
        const instructions = byId('clinic-messenger-test-instructions');
        instructions.open = true;
        byId('clinic-messenger-copy-test').focus();
      } else chat.focus();
    } catch (error) {
      if (selectedMessengerGuide()?.locationId === setup.locationId) messengerGuideStatus(error.message, 'error');
    } finally { button.disabled = false; }
  }
  byId('clinic-messenger-start-test').addEventListener('click', startSetupTest);
  byId('clinic-messenger-restart-test').addEventListener('click', startSetupTest);
  async function copySetupMessage() {
    const attempt = setupTest;
    if (!attempt?.message || attempt.expiresAt <= Date.now()) {
      renderMessengerGuide();
      return false;
    }
    const field = byId('clinic-messenger-test-message');
    try {
      await navigator.clipboard.writeText(attempt.message);
      if (attempt !== setupTest || guide.hidden) return false;
      return true;
    } catch {
      if (attempt === setupTest && !guide.hidden) {
        byId('clinic-messenger-test-instructions').open = true;
        field.focus();
        field.select();
        messengerGuideStatus('Copy the selected test message and paste it into the clinic’s Messenger chat.');
      }
      return false;
    }
  }
  byId('clinic-messenger-copy-test').addEventListener('click', async () => {
    if (await copySetupMessage()) messengerGuideStatus('Test message copied.', 'success');
  });
  byId('clinic-messenger-find-page').addEventListener('click', () => {
    if (!setupTest?.message) return;
    setupTest.opened = true;
    renderMessengerGuide();
    byId('clinic-messenger-check-test').focus();
  });
  byId('clinic-messenger-test-page').addEventListener('click', event => {
    if (!setupTest?.message || setupTest.expiresAt <= Date.now()) {
      event.preventDefault();
      renderMessengerGuide();
      return;
    }
    setupTest.opened = true;
    messengerGuideStatus();
    renderMessengerGuide();
    byId('clinic-messenger-check-test').focus();
    void copySetupMessage().then(copied => {
      if (copied) messengerGuideStatus('Copied. Paste the test message into the clinic’s Messenger chat and press Send.', 'success');
    });
  });
  async function checkSetupReply() {
    const attempt = setupTest;
    if ((!attempt?.opened && !receivedSetupTest()) || guide.hidden || checkingTest || messengerTestComplete()) return;
    const button = byId('clinic-messenger-check-test');
    checkingTest = true;
    button.disabled = true;
    button.textContent = 'Checking…';
    try {
      const setup = selectedMessengerGuide();
      if (setup?.selfService) {
        const updated = await request('/clinic/messenger/setups?accountId=' + encodeURIComponent(setup.accountId));
        if (selectedMessengerGuide() !== setup) return;
        const selected = updated.find(item => item.locationId === setup.locationId && item.selfService);
        if (selected) Object.assign(setup, selected);
        renderMessengerGuide();
      }
      await refreshActivity(true);
      if (attempt !== setupTest || guide.hidden) return;
      if (messengerTestComplete()) {
        messengerGuideStatus();
        if (document.activeElement === document.body || document.activeElement === button) {
          byId(setup?.selfService && setup.selfServiceStatus !== 'connected' ? 'clinic-messenger-activate' : 'clinic-messenger-test-help').focus();
        }
      } else {
        messengerGuideStatus(receivedSetupTest() || (attempt?.expiresAt && attempt.expiresAt <= Date.now()) ? '' :
          'Still waiting for the test reply. If you’ve sent the message, give it a few seconds and check again.');
      }
    } catch (error) {
      if (attempt === setupTest && !guide.hidden) messengerGuideStatus(error.message, 'error');
    } finally {
      checkingTest = false;
      button.disabled = false;
      button.textContent = 'Check for reply';
    }
  }
  byId('clinic-messenger-check-test').addEventListener('click', checkSetupReply);
  window.addEventListener('focus', checkSetupReply);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkSetupReply();
  });
  function openDailyWork() {
    switchWorkspaceView('daily', true);
    byId('clinic-inbox-title').focus();
  }
  byId('clinic-messenger-open-daily').addEventListener('click', openDailyWork);
  byId('clinic-messenger-view-booking-test').addEventListener('click', () => openInboxFilter('tests'));
  heroAction.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const destination = heroAction.getAttribute('href');
    if (destination === '#clinic-create') {
      byId('clinic-create-form').querySelector('input').focus();
    } else if (destination === '/clinic/?view=daily') {
      openDailyWork();
    } else {
      switchWorkspaceView('setup', true);
      channelSteps.find(step => step.link.dataset.connected !== 'true')?.link.click();
    }
  });

  function createChannelSteps() {
    const list = byId('clinic-channels');
    const steps = Object.entries(setupChannelLabels).map(([channel, name]) => {
      const panel = document.createElement('details');
      panel.id = 'clinic-channel-' + channel;
      panel.className = 'clinic-panel clinic-channel-detail';
      panel.hidden = true;
      const heading = document.createElement('summary');
      heading.textContent = name;
      const body = document.createElement('div');
      const feedback = document.createElement('p');
      feedback.className = 'clinic-channel-feedback';
      feedback.setAttribute('role', 'status');
      panel.append(heading, body, feedback);
      if (channel === 'facebook_messenger') panel.append(guide);

      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#' + panel.id;
      const marker = document.createElement('span');
      marker.className = 'clinic-channel-marker';
      marker.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = name;
      const badge = document.createElement('small');
      badge.className = 'clinic-connect-stage';
      const action = document.createElement('span');
      action.className = 'clinic-connect-link-action';
      const updated = document.createElement('small');
      updated.className = 'clinic-connection-updated';
      updated.hidden = true;
      copy.append(title, badge, updated);
      link.append(marker, copy, action);
      item.append(link);
      list.append(item);
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        panel.open = true;
        heading.focus({ preventScroll: true });
        panel.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      });
      panel.addEventListener('toggle', () => {
        if (panel.open) link.setAttribute('aria-current','true');
        else link.removeAttribute('aria-current');
      });
      return { channel, panel, heading, body, link, marker, badge, action, feedback, updated };
    });
    return steps;
  }

  function workspaceIcon(name) {
    const paths = {
      overview:'<path d="M3 11l9-7 9 7M6 10v10h12V10M10 20v-6h4v6"/>',
      daily:'<rect x="5" y="4" width="14" height="16" rx="2"/><path d="m8 9 1 1 2-2m2 2h3m-8 5 1 1 2-2m2 2h3"/>',
      setup:'<path d="m10 14 4-4m-6 6-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m2-1 4-4a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0"/>',
      revenue:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 16v-3m4 3V8m4 8v-5"/>',
      profile:'<path d="M5 20V6h14v14M3 20h18M9 10h6m-6 4h6"/>',
      settings:'<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
      bell:'<path d="M5 17h14l-2-3v-4a5 5 0 0 0-10 0v4l-2 3Zm5 3a2 2 0 0 0 4 0"/>'
    };
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
  }

  function createWorkspaceControls() {
    const controls = document.createElement('div');
    controls.className = 'clinic-workspace-controls';
    controls.innerHTML = `<details id="clinic-alerts-menu">
      <summary>${workspaceIcon('bell')}<span>Alerts</span><span id="clinic-alert-count" hidden></span></summary>
      <section class="clinic-workspace-popover" aria-label="Recent clinic activity">
        <h2>Recent clinic activity</h2>
        <button type="button" id="clinic-alert-sound" aria-pressed="false">Enable alert sound</button>
        <ul id="clinic-support-alerts" aria-label="Eden support" hidden></ul>
        <ul id="clinic-workspace-alerts" aria-label="Recent activity"></ul>
      </section>
    </details>
    <details id="clinic-account-menu">
      <summary>${workspaceIcon('settings')}<span>Account</span></summary>
      <div class="clinic-workspace-popover">
        <div id="clinic-workspace-identity"></div>
        <button type="button" id="clinic-open-settings">Settings</button>
        <button type="button" id="clinic-open-support">Ask Eden</button>
        <a href="/">Eden services</a>
      </div>
    </details>`;
    const menu = controls.querySelector('#clinic-account-menu');
    const alerts = controls.querySelector('#clinic-alerts-menu');
    alerts.addEventListener('toggle', () => {
      if (alerts.open) void refreshSupportAlerts();
    });
    const sound = controls.querySelector('#clinic-alert-sound');
    sound.hidden = !window.AudioContext;
    sound.onclick = async () => {
      const enabled = sound.getAttribute('aria-pressed') !== 'true';
      try {
        if (!alertAudio) alertAudio = new AudioContext();
        if (enabled) await alertAudio.resume();
        else await alertAudio.suspend();
        sound.setAttribute('aria-pressed',String(enabled));
        sound.textContent = enabled ? 'Mute alert sound' : 'Enable alert sound';
      } catch { sound.textContent = 'Sound unavailable'; }
    };
    const toolbar = byId('clinic-identity').closest('.clinic-toolbar');
    menu.querySelector('#clinic-workspace-identity').append(toolbar);
    menu.querySelector('#clinic-open-settings').onclick = () => {
      menu.open = false;
      switchWorkspaceView('settings',true);
      byId('clinic-settings-view').querySelector('h1').focus();
    };
    for (const [details, other] of [[menu,alerts],[alerts,menu]]) {
      details.addEventListener('toggle',()=>{ if (details.open) other.open = false; });
      details.addEventListener('keydown',event=>{
        if (event.key==='Escape' && details.open) {
          details.open = false;
          details.querySelector('summary').focus();
        }
      });
    }
    document.addEventListener('click',event=>{
      for (const details of [menu,alerts]) if (!details.contains(event.target)) details.open = false;
    });
    if (window.ClinicNetAskEden) {
      const {mount, previewReply, publicReply, facebookPageHelp} = window.ClinicNetAskEden;
      const channelByGuide = {messenger:'facebook_messenger', 'website-chat':'website_chat', phone:'ai_phone'};
      askEden = mount({
        workspaceContext: () => state.session &&
          state.locations.find(item => item.id === byId('clinic-location').value)?.name,
        feedbackSurface: () => state.session ? 'workspace' : 'public',
        async answerQuestion(question, history, topic) {
          if (!state.session) return (previewReply || publicReply)(question, history);
          const pageHelp = facebookPageHelp?.(question, topic);
          if (pageHelp?.kind === 'meta') return pageHelp;
          if (pageHelp?.kind === 'connect') {
            const accountId = byId('clinic-account').value;
            const locationId = byId('clinic-location').value;
            const clinic = state.locations.find(item => item.id === locationId);
            const userId = state.session?.user?.id;
            const current = () => state.session?.user?.id === userId &&
              byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
            return {...pageHelp, clinicName:clinic?.name, topic:{channel:'facebook_messenger'}, feedbackTopic:'messenger',
              action:'Open Facebook Messenger in Connect',
              onAction:()=> {
                if (!current()) return;
                switchWorkspaceView('setup',true);
                channelSteps.find(step=>step.channel==='facebook_messenger')?.link.click();
              }};
          }
          const reply = publicReply(question);
          const followUp = /^(?:what (?:now|next|should i do)|(?:i )?(?:already |just )?(?:sent|ran|tried|made) (?:it|a test|the test|a test call)|nothing (?:showed up|came through)|it still (?:doesn.t work|isn.t working)|(?:i )?(?:still )?(?:can.t|cannot) (?:find|see) it)\b/i;
          const lookup = workspaceSupportLookup(question, topic);
          if (lookup) return {...await answerWorkspaceLookup(lookup), source:'workspace',
            feedbackTopic:lookup.lookup === 'facts' ? 'clinic-facts' : 'daily-action'};
          const testQuestion = /\btest\b/i.test(question);
          const channel = channelByGuide[reply.guide] || (!reply.guide && followUp.test(question) ? topic?.channel : null);
          if (channel) {
            const checkTest = channel === 'facebook_messenger' && (testQuestion ||
              (!reply.guide && (topic?.checkTest || /(?:showed up|came through|find it|see it)/i.test(question))));
            return {...await answerChannelStatus(channel, checkTest), source:'workspace',
              feedbackTopic:checkTest ? 'messenger-test' : reply.guide || 'connection'};
          }
          if (loadedGeneration !== state.generation ||
              !state.locations.some(item => item.id === byId('clinic-location').value)) return reply;
          if (reply.view === 'alerts') {
            if (!isClinicOwner) return {answer:'Ask the clinic owner to open Alerts for the requested location.', guide:reply.guide, source:'permissions'};
            return {...reply, onAction:() => {
              alerts.open = true;
              alerts.querySelector('summary').focus();
            }};
          }
          if (['profile','revenue'].includes(reply.view) && !canManageClinic) {
            return {answer:'Ask a clinic owner or admin to open this section.', guide:reply.guide, source:'permissions'};
          }
          if (window.EdenSupportKnowledge?.isGeneralOperationsQuestion(question)) {
            return (previewReply || publicReply)(question);
          }
          return {...reply, onAction:reply.view ? () => switchWorkspaceView(reply.view,true) : undefined};
        }
      });
      const entry = menu.querySelector('#clinic-open-support');
      entry.onclick = () => {
        menu.open = false;
        askEden.open(menu.querySelector('summary'));
      };
    }
    return controls;
  }

  function clearWorkspaceAlerts() {
    byId('clinic-alerts-menu').open = false;
    byId('clinic-account-menu').open = false;
    askEden?.reset();
    const list = byId('clinic-workspace-alerts');
    const message = document.createElement('li');
    message.textContent = 'Choose a clinic to see its recent activity.';
    list.replaceChildren(message);
    ++supportAlertRequest;
    workspaceAttentionCount = 0;
    supportAlertCount = 0;
    const supportList = byId('clinic-support-alerts');
    supportList.replaceChildren();
    supportList.hidden = true;
    updateWorkspaceAlertCount();
    observedAlerts.clear();
    alertScope = undefined;
  }

  function updateWorkspaceAlertCount() {
    const count = byId('clinic-alert-count');
    const total = workspaceAttentionCount + supportAlertCount;
    count.hidden = total === 0;
    count.textContent = String(total);
  }

  async function refreshSupportAlerts(locationId = byId('clinic-location').value, generation = state.generation) {
    if (!operationsAvailable || !isClinicOwner || !locationId) return;
    const requestId = ++supportAlertRequest;
    try {
      const {data, error} = await state.client.rpc('eden_support_notifications', {p_location: locationId});
      if (error || !Array.isArray(data) || requestId !== supportAlertRequest || generation !== state.generation ||
          locationId !== byId('clinic-location').value) return;
      const list = byId('clinic-support-alerts');
      const rows = data.map(item => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.reviewId = item.id;
        const title = document.createElement('strong');
        title.textContent = ClinicOperations.notificationTitle(item);
        const detail = document.createElement('span');
        detail.textContent = ClinicOperations.targetLabel(item.target);
        button.append(title, detail);
        button.onclick = () => {
          byId('clinic-alerts-menu').open = false;
          switchWorkspaceView('settings', true);
          void workspaceViews.ownerSupport.firstElementChild?.openReview(item.id);
        };
        row.append(button);
        return row;
      });
      const focusedReview = list.contains(document.activeElement) ? document.activeElement.dataset.reviewId : null;
      list.replaceChildren(...rows);
      list.hidden = !rows.length;
      if (focusedReview) {
        const replacement = rows.find(row => row.firstElementChild.dataset.reviewId === focusedReview);
        (replacement?.firstElementChild || byId('clinic-alerts-menu').querySelector('summary')).focus();
      }
      supportAlertCount = rows.length;
      updateWorkspaceAlertCount();
    } catch {
      // Leave the current alerts visible if a refresh fails.
    }
  }

  function renderWorkspaceAlerts(activity, attention, booked) {
    const list = byId('clinic-workspace-alerts');
    const needsAction = new Set(attention);
    const confirmed = new Set(booked);
    const recent = activity.filter(event=>event.event_key && !event.details?.demo &&
      (followupKinds.includes(event.kind) || confirmed.has(event))).slice(0,12);
    workspaceAttentionCount = attention.filter(event=>!event.details?.demo).length;
    updateWorkspaceAlertCount();
    const scope = byId('clinic-account').value + '/' + byId('clinic-location').value;
    if (scope !== alertScope) observedAlerts.clear();
    const keys = recent.map(event=>event.event_key + (confirmed.has(event) ? ':booked' : ':received'));
    if (scope===alertScope && keys.some(key=>!observedAlerts.has(key)) && alertAudio?.state==='running') {
      const note = alertAudio.createOscillator();
      const volume = alertAudio.createGain();
      const now = alertAudio.currentTime;
      note.frequency.value = 660;
      volume.gain.setValueAtTime(.07,now);
      volume.gain.exponentialRampToValueAtTime(.001,now+.16);
      note.connect(volume).connect(alertAudio.destination);
      note.start(now);
      note.stop(now+.17);
    }
    alertScope = scope;
    keys.forEach(key=>observedAlerts.add(key));
    const rows = recent.map(event => {
      const item = document.createElement('li');
      const action = document.createElement('button');
      action.type = 'button';
      const label = document.createElement('strong');
      label.textContent = event.kind==='call.followup_needed' ? 'Missed call' : confirmed.has(event) ? 'Confirmed booking' :
        event.kind==='booking.requested' ? 'Booking request' : 'Clinic inquiry';
      const detail = document.createElement('span');
      detail.textContent = (bookingSourceLabels[event.channel] || 'Clinic activity') + (needsAction.has(event) ? ' · Needs attention' : '');
      action.append(label,detail);
      action.onclick = () => {
        byId('clinic-alerts-menu').open = false;
        switchWorkspaceView('daily',true);
        if (!openBookedActivity(event.event_key,false,'all')) byId('clinic-daily-attention').focus();
      };
      item.append(action);
      return item;
    });
    for (const step of channelSteps.filter(step=>step.link.dataset.connectionStatus==='action_required')) {
      const item = document.createElement('li');
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = setupChannelLabels[step.channel] + ' needs attention';
      action.onclick = () => {
        byId('clinic-alerts-menu').open = false;
        switchWorkspaceView('setup',true);
        step.link.click();
      };
      item.append(action);
      rows.push(item);
    }
    if (list.contains(document.activeElement)) byId('clinic-alerts-menu').querySelector('summary').focus();
    list.replaceChildren(...rows);
    if (!rows.length) {
      const message = document.createElement('li');
      message.textContent = 'No recent booking or inquiry activity.';
      list.append(message);
    }
  }

  function createWorkspaceViews() {
    const dashboard = byId('clinic-dashboard');
    const selectors = dashboard.querySelector('.clinic-selectors');
    const switcher = document.createElement('details');
    switcher.className = 'clinic-location-switcher';
    switcher.innerHTML = '<summary><span id="clinic-switcher-name">Clinic location</span><span>Switch location</span></summary>';
    selectors.before(switcher);
    switcher.append(selectors);
    const setup = document.createElement('div');
    setup.id = 'clinic-setup-view';
    const work = document.createElement('div');
    work.id = 'clinic-daily-view';
    const overview = byId('clinic-owner-overview');
    const revenue = byId('clinic-revenue-view');
    const profile = document.createElement('section');
    profile.id = 'clinic-profile-view';
    profile.className = 'clinic-panel clinic-workspace-admin';
    profile.innerHTML = '<h1 id="clinic-profile-title" tabindex="-1">Clinic profile</h1><p id="clinic-profile-location"></p><div id="clinic-approved-facts"></div><div id="clinic-profile-channels"></div><p id="clinic-profile-editor-status" class="clinic-channel-feedback" role="status"></p>';
    const settings = document.createElement('section');
    settings.id = 'clinic-settings-view';
    settings.className = 'clinic-workspace-admin';
    settings.innerHTML = '<h1 tabindex="-1">Settings</h1><section class="clinic-panel"><h2>Account</h2><p id="clinic-settings-identity"></p><p>Workspace sign-in uses a code sent to your email.</p><button type="button" id="clinic-settings-signout" class="clinic-secondary">Sign out</button></section><section class="clinic-panel" id="clinic-settings-alerts"><h2>Staff alerts</h2><p id="clinic-settings-alert-note">Staff alert email is unavailable for this clinic.</p></section>';
    settings.querySelector('#clinic-settings-alerts').append(alertEmailForm);
    const ownerSupport = document.createElement('div');
    const operatorPanel = document.createElement('section');
    operatorPanel.className = 'clinic-panel clinic-ops-operator';
    operatorPanel.hidden = true;
    dashboard.before(operatorPanel);
    settings.append(byId('clinic-team-invite'),ownerSupport);
    settings.querySelector('#clinic-settings-signout').onclick = () => byId('clinic-signout').click();
    dashboard.append(overview,work,revenue,setup,profile,settings);
    setup.append(channelNav,...channelSteps.map(step=>step.panel));
    work.append(daily);

    const views = document.createElement('nav');
    views.className = 'clinic-view-switch';
    views.setAttribute('aria-label','Clinic Workspace');
    const links = {};
    for (const [key,label] of [['overview','Home'],['daily','Daily Action'],['setup','Connect'],['revenue','Revenue'],['profile','Clinic profile']]) {
      const link = document.createElement('a');
      link.href = '/clinic/?view=' + key;
      link.innerHTML = workspaceIcon(key) + '<span>' + label + '</span>';
      link.addEventListener('click',event=>{
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        switchWorkspaceView(key,true);
      });
      links[key] = link;
      views.append(link);
    }
    const rail = document.createElement('aside');
    rail.className = 'clinic-workspace-rail';
    rail.innerHTML = '<a class="clinic-workspace-brand" href="/clinic/?view=overview" aria-label="Eden Clinic Workspace home"><img src="/assets/clinicnet-favicon.png?v=brand-3" alt="" width="36" height="36"></a>';
    rail.append(views);
    const controls = createWorkspaceControls();
    rail.append(controls);
    byId('clinic-authenticated').prepend(rail);
    const today = document.createElement('div');
    today.className = 'clinic-overview-today';
    today.innerHTML = '<h2>Today at your clinic</h2><div class="clinic-overview-today-actions"><button type="button" id="clinic-home-attention"></button><button type="button" id="clinic-home-appointments"></button></div>';
    today.querySelector('#clinic-home-attention').onclick = () => {
      switchWorkspaceView('daily',true);
      byId('clinic-daily-attention').click();
    };
    today.querySelector('#clinic-home-appointments').onclick = () => {
      switchWorkspaceView('daily',true);
      const target = byId('clinic-today-title');
      target.focus();
      target.scrollIntoView({block:'nearest'});
    };
    overview.querySelector('.clinic-overview-header').after(today);
    return {overview,setup,work,revenue,profile,settings,links,ownerSupport,operatorPanel};
  }

  function switchWorkspaceView(view, updateUrl = false) {
    document.querySelector('.clinic-location-switcher').open = view==='settings';
    const clinicLabel = byId('clinic-location').selectedOptions[0]?.textContent;
    byId('clinic-switcher-name').textContent = clinicLabel || 'Clinic workspace';
    workspaceView = ['setup','settings'].includes(view) || (canManageClinic && ['overview','revenue','profile'].includes(view)) ? view : 'daily';
    const setup = workspaceView === 'setup';
    workspaceViews.setup.hidden = !setup;
    workspaceViews.work.hidden = workspaceView !== 'daily';
    workspaceViews.overview.hidden = workspaceView !== 'overview';
    workspaceViews.links.overview.hidden = !canManageClinic;
    workspaceViews.links.revenue.hidden = !canManageClinic;
    workspaceViews.links.profile.hidden = !canManageClinic;
    workspaceViews.profile.hidden = workspaceView !== 'profile';
    workspaceViews.settings.hidden = workspaceView !== 'settings';
    workspaceViews.revenue.hidden = workspaceView !== 'revenue';
    byId('clinic-rescue').open = workspaceView === 'revenue';
    if (workspaceView === 'overview') loadOwnerRevenue();
    if (workspaceView === 'profile') loadApprovedClinicFacts();
    channelNav.hidden = !setup || channelSteps.every(({ panel }) => panel.hidden);
    updateHeroAction();
    for (const [key, link] of Object.entries(workspaceViews.links)) {
      const parameters = new URLSearchParams({view:key});
      for (const field of ['account','location']) {
        const value = byId('clinic-'+field).value;
        if (value) parameters.set(field,value);
      }
      link.href = '/clinic/?' + parameters;
      if (key===workspaceView) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    if (updateUrl) {
      const url = new URL(location.href);
      url.searchParams.set('view',workspaceView);
      for (const key of ['account','location']) {
        const value = byId('clinic-'+key).value;
        if (value) url.searchParams.set(key,value);
      }
      url.searchParams.delete('setup');
      url.searchParams.delete('report');
      if (url.hash.startsWith('#clinic-')) url.hash='';
      history.replaceState(null,'',url);
    }
  }

  function updateHeroAction() {
    const needsWorkspace = !byId('clinic-create').hidden;
    const channelsReady = !daily.hidden;
    workspaceHero.hidden = Boolean(state.session) && (['overview','revenue','profile','settings'].includes(workspaceView) ||
      (workspaceView === 'daily' && channelsReady) || (workspaceView === 'setup' && !channelNav.hidden));
    const opensDaily = channelsReady && (!canManageClinic || channelSteps.every(step => step.link.dataset.connected === 'true'));
    heroAction.hidden = workspaceView === 'overview' || !state.session || (!needsWorkspace && (!channelsReady || (opensDaily && workspaceView === 'daily')));
    if (heroAction.hidden) return;
    heroAction.setAttribute('href', needsWorkspace ? '#clinic-create' : '/clinic/?view=' + (opensDaily ? 'daily' : 'setup'));
    heroAction.textContent = needsWorkspace ? 'Create your workspace' : opensDaily ? 'Open Daily Action' : 'Channel setup';
  }

  function clearRevenueView() {
    byId('clinic-revenue-location').textContent = '';
    ClinicRescue.reports({manager:false});
  }

  function clearOwnerOverview() {
    overviewLocation = undefined;
    workspaceViews.links.overview.href = '/clinic/?view=overview';
    workspaceViews.links.revenue.href = '/clinic/?view=revenue';
    byId('clinic-overview-location').textContent = '';
    byId('clinic-profile-location').textContent = '';
    byId('clinic-profile-channels').replaceChildren();
    byId('clinic-profile-editor-status').textContent = '';
    byId('clinic-approved-facts').replaceChildren();
    clinicFactsRequest = undefined;
    byId('clinic-home-attention').textContent = 'Review Daily Action';
    byId('clinic-home-appointments').textContent = 'Open today’s appointments';
    byId('clinic-overview-connections').replaceChildren();
    byId('clinic-overview-revenue').textContent = 'Loading clinic…';
    byId('clinic-overview-open-report').hidden = true;
  }

  async function loadApprovedClinicFacts() {
    const locationId = byId('clinic-location').value;
    if (!locationId || !canManageClinic || !state.session) return;
    const host = byId('clinic-approved-facts');
    const userId = state.session.user.id;
    const request = {locationId,userId};
    if (clinicFactsRequest?.locationId===locationId && clinicFactsRequest?.userId===userId) return;
    clinicFactsRequest = request;
    const current = () => clinicFactsRequest===request && state.session?.user?.id===userId &&
      byId('clinic-location').value===locationId && canManageClinic;
    empty(host,'Loading approved facts…');
    try {
      const {data,error} = await timedRead(state.client.rpc('workspace_clinic_facts',{p_location:locationId}));
      if (!current()) return;
      if (error) throw error;
      const form = document.createElement('form');
      form.className = 'clinic-form clinic-approved-facts-form';
      form.innerHTML = `<h2>Approved clinic facts</h2>
        <p>Update your Messenger replies here. To change Website Chat, open the <a href="#clinic-profile-website_chat">AI receptionist editor</a> below. <a href="#clinic-profile-ai_phone">AI Phone</a> has its own setup.</p>
        <label>Services<textarea name="services" required maxlength="900"></textarea></label>
        <label>Opening hours<textarea name="hours" required maxlength="900"></textarea></label>
        <label>Address<textarea name="address" required maxlength="900"></textarea></label>
        <label>Booking instructions<textarea name="bookingRules" required maxlength="900"></textarea></label>
        <p>Use information your clinic has approved for patients. Leave out patient details.</p>
        <label class="clinic-facts-confirm"><input name="approved" type="checkbox" required> I approve these facts for patient-facing use on Messenger.</label>
        <button type="submit">Approve and save facts</button>
        <p role="status"></p>`;
      for (const link of form.querySelectorAll('a[href^="#clinic-profile-"]')) {
        link.onclick = event => {
          const action = byId(link.hash.slice(1));
          if (!action) return;
          event.preventDefault();
          focusProfileControl(action);
        };
      }
      let approved = data;
      for (const area of form.querySelectorAll('textarea')) area.value = data?.[area.name] || '';
      const note = form.querySelector('[role="status"]');
      if (data?.profileApprovedAt) note.textContent = 'Approved '+new Date(data.profileApprovedAt).toLocaleDateString()+'.';
      form.onsubmit = async event => {
        event.preventDefault();
        if (!current() || !form.reportValidity()) return;
        const button = form.querySelector('button');
        if (button.disabled) return;
        const facts = Object.fromEntries([...form.querySelectorAll('textarea')].map(area=>[area.name,area.value.trim()]));
        if (Object.values(facts).some(value=>!value)) {
          note.textContent = 'Enter all four clinic facts.';
          return;
        }
        button.disabled = true;
        const approval = form.elements.approved;
        approval.disabled = true;
        note.textContent = 'Saving approved clinic facts…';
        try {
          const {data,error} = await state.client.rpc('workspace_clinic_facts',{
            p_location:locationId,p_facts:facts,p_expected:approved
          });
          if (!current()) return;
          if (error) {
            if (error.code==='40001') {
              note.textContent = 'Someone changed these facts. Copy any edits you want to keep, then reload.';
              if (!form.querySelector('[data-reload-facts]')) {
                const reload = document.createElement('button');
                reload.type = 'button';
                reload.dataset.reloadFacts = '';
                reload.className = 'clinic-secondary';
                reload.textContent = 'Reload saved facts';
                reload.onclick = () => { clinicFactsRequest = undefined; void loadApprovedClinicFacts(); };
                note.after(reload);
              }
              return;
            }
            throw error;
          }
          approved = data;
          const messenger = selectedMessengerGuide();
          if (messenger) {
            messenger.facts = data;
            renderChannels();
            renderMessengerGuide({resetFacts:true});
          }
          approval.checked = false;
          note.textContent = 'Approved facts saved for this location.';
        } catch { if (current()) note.textContent = 'Could not save clinic facts. Try again.'; }
        finally { button.disabled = false; approval.disabled = false; }
      };
      host.replaceChildren(form);
    } catch {
      if (!current()) return;
      clinicFactsRequest = undefined;
      empty(host,'Approved clinic facts are unavailable right now.');
    }
  }

  function focusProfileControl(control) {
    control.focus({preventScroll:true});
    control.scrollIntoView({
      block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'
    });
  }

  function renderClinicProfile() {
    const locationId = byId('clinic-location').value;
    const location = state.locations.find(row=>row.id===locationId);
    if (!location || !canManageClinic) return;
    byId('clinic-profile-location').textContent = location.name;
    const rows = channelSteps.map(({channel, link, badge}) => {
      const row = document.createElement('section');
      row.className = 'clinic-profile-row';
      const title = document.createElement('h2');
      title.textContent = setupChannelLabels[channel];
      const stateLabel = document.createElement('p');
      stateLabel.textContent = [badge.textContent,badge.title].filter(Boolean).join(' · ');
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'clinic-secondary';
      action.id = 'clinic-profile-' + channel;
      action.textContent = {
        website_chat:'Edit AI receptionist', facebook_messenger:'Edit Messenger facts', ai_phone:'Open AI Phone setup'
      }[channel];
      action.onclick = () => {
        if (channel==='website_chat') {
          void openWebsiteSetup(action, (message, kind = 'info') => {
            const status = byId('clinic-profile-editor-status');
            status.textContent = message;
            status.dataset.kind = kind;
          });
        } else if (channel==='facebook_messenger') {
          const field = byId('clinic-approved-facts').querySelector('textarea');
          if (field) focusProfileControl(field);
          else {
            byId('clinic-approved-facts').scrollIntoView({block:'start'});
            void loadApprovedClinicFacts();
          }
        } else {
          switchWorkspaceView('setup',true);
          link.click();
        }
      };
      row.append(title,stateLabel,action);
      return row;
    });
    byId('clinic-profile-channels').replaceChildren(...rows);
  }

  function renderOverviewConnections() {
    if (!overviewLocation) return;
    const list = byId('clinic-overview-connections');
    const focusedChannel = list.contains(document.activeElement) ? document.activeElement.dataset.channel : null;
    const entries = channelSteps.map(({channel,badge,link}) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = setupChannelLabels[channel];
      const stateLabel = document.createElement('span');
      stateLabel.className = 'clinic-overview-service-status';
      stateLabel.dataset.connected = link.dataset.connected;
      stateLabel.textContent = badge.textContent;
      const action = document.createElement('a');
      action.className = 'clinic-overview-link';
      action.href = '/clinic/?' + new URLSearchParams({view:'setup',account:overviewLocation.accountId,
        location:overviewLocation.locationId,setup:channel});
      action.textContent = 'Manage';
      action.dataset.channel = channel;
      action.setAttribute('aria-label','Manage ' + title.textContent);
      action.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        switchWorkspaceView('setup',true);
        link.click();
      });
      row.append(title,stateLabel,action);
      return row;
    });
    list.replaceChildren(...entries);
    if (focusedChannel) [...list.querySelectorAll('a')].find(link=>link.dataset.channel===focusedChannel)?.focus({preventScroll:true});
  }

  function loadOwnerRevenue() {
    const clinic = overviewLocation;
    if (!clinic) return;
    const request = Symbol();
    clinic.revenueRequest = request;
    ClinicRescue.overview({
      client:state.client,
      locationId:clinic.locationId,
      read:timedRead,
      valid:()=>overviewLocation===clinic && clinic.revenueRequest===request && canManageClinic && Boolean(state.session)
    });
  }

  byId('clinic-overview-open-report').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    switchWorkspaceView('revenue',true);
    byId('clinic-revenue-title').focus();
  });

  function renderWorkspaceHero(signedIn) {
    byId('clinic-guest-hero').hidden = signedIn;
    byId('clinic-member-hero').hidden = !signedIn;
    workspaceHero.classList.toggle('clinic-hero-signed-in', signedIn);
    workspaceHero.setAttribute('aria-labelledby', signedIn ? 'clinic-workspace-member-title' : 'clinic-workspace-title');
    const photo = byId('clinic-member-hero-image');
    if (signedIn && !photo.hasAttribute('src')) photo.src = photo.dataset.src;
    updateHeroAction();
  }

  function hideChannelSetup() {
    channelNav.hidden = true;
    byId('clinic-connect-next').hidden = true;
    for (const { panel, feedback } of channelSteps) {
      panel.hidden = true;
      panel.open = false;
      feedback.textContent = '';
    }
  }

  function channelFeedback(channel, message, kind = 'info') {
    const step = channelSteps.find(item=>item.channel===channel);
    step.feedback.textContent = message;
    step.feedback.dataset.kind = kind;
  }

  function channelButton(label, action, secondary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (secondary) button.className = 'clinic-secondary';
    button.addEventListener('click',()=>action(button));
    return button;
  }

  function channelStatus(channel, connection, pageLive) {
    if (pageLive) return 'Page live · inbox unverified';
    if (!connection) return 'Not set up';
    if (connection.status==='requested') return {
      website_chat:'Inbox unverified',facebook_messenger:'Access pending',ai_phone:'Number pending'
    }[channel];
    return {
      verifying:'Ready to test',connected:'Connected',action_required:'Action needed',disconnected:'Disconnected'
    }[connection.status] || 'Check setup';
  }

  function phoneSetup(row, detail, connection) {
    const number = /^\+[1-9]\d{7,14}$/.test(connection?.forwarding_number||'')?connection.forwarding_number:null;
    if (number && ['verifying','connected'].includes(connection.status)) {
      detail.textContent = connection.status==='connected'?'Your missed-call forwarding is connected.':'Your forwarding number is ready. Complete the steps below.';
      const guide = document.createElement('div');
      guide.className = 'clinic-phone-steps';
      const destination = document.createElement('p');
      destination.textContent = 'Forwarding number ';
      const display = document.createElement('strong');
      display.textContent = number;
      destination.append(display);
      guide.append(destination, channelButton('Copy number', async () => {
        try {
          await navigator.clipboard.writeText(number);
          channelFeedback('ai_phone','Forwarding number copied.');
        } catch {
          const range = document.createRange();
          range.selectNodeContents(display);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
          channelFeedback('ai_phone','Select and copy the forwarding number shown.');
        }
      },true));
      if (connection.status==='verifying') {
        const steps = document.createElement('ol');
        for (const text of [
          'Use your phone provider’s settings to forward unanswered calls to the number above. If your provider supports forwarding on busy, you can enable that too.',
          'From another phone, call your usual clinic number and let it ring without answering. Speak to Eve, then hang up.',
          'Select Check test call. The completed call should appear in Daily Action once it is verified.'
        ]) {
          const step = document.createElement('li');
          step.textContent = text;
          steps.append(step);
        }
        guide.append(steps,channelButton('Check test call',checkPhoneSetup,true));
      }
      row.append(guide);
      return;
    }
    if (connection) {
      detail.textContent = connection.status==='requested' || connection.status==='verifying'
        ? 'Eden is preparing this location’s forwarding number. Check here for the number and test steps when it is ready.'
        : 'This line needs attention. Check its setup status before changing your clinic’s forwarding settings.';
      row.append(channelButton('Check phone setup',checkPhoneSetup,true));
    } else {
      detail.textContent = 'Request a forwarding number for this clinic. Once it is assigned, you can forward unanswered calls and test the line here.';
      if (canManageClinic) row.append(channelButton('Start phone setup',button=>requestConnection('ai_phone',button)));
    }
  }

  function connectClinicAction(channel, status) {
    if (!canManageClinic) return ['View status','A clinic owner or admin manages service connections.'];
    if (status === 'connected') return ['Manage','Review this connection and its settings.'];
    if (status === 'messenger_setup') return ['Continue setup','Continue with your next Messenger setup step.'];
    if (status === 'facts') return ['Review clinic details','Confirm the information Eden uses when replying to patients.'];
    if (status === 'action_required') return ['Review setup','Review the connection and the steps to restore service.'];
    if (status === 'disconnected') return ['Review reconnection','Open the setup steps to get this service working again.'];
    if (status === 'requested') return ['View request','Your setup request is still in progress.'];
    if (status === 'verifying') {
      return channel==='website_chat' ? ['Check website setup','Send a test inquiry from the clinic website to verify inbox delivery.'] :
        ['Review test steps',channel==='facebook_messenger' ? 'Send a private Messenger test to verify Eden’s reply.' :
          'Place a forwarded test call and check that it reaches Daily Action.'];
    }
    return ['Set up',channel==='website_chat' ? 'Set up your clinic’s website receptionist.' :
      channel==='facebook_messenger' ? 'Start connecting your clinic’s Facebook Page.' :
        'Request a forwarding number for missed calls.'];
  }

  function renderConnectClinic() {
    const clinic = state.locations.find(row=>row.id===byId('clinic-location').value);
    byId('clinic-connect-location').textContent = clinic?.name || '';
    const connected = channelSteps.filter(step=>step.link.dataset.connected==='true').length;
    byId('clinic-connect-progress').textContent = connected + ' of ' + channelSteps.length + ' connected';
    if (window.edenClinicPreview && canManageClinic && clinic) {
      renderSetupJourney(clinic.id);
      return;
    }

    const priority = ['action_required','disconnected','facts','verifying','unconfigured'];
    const messenger = channelSteps.find(step => step.channel === 'facebook_messenger');
    const messengerConnection = state.connections.find(item => item.channel === 'facebook_messenger');
    const { messengerSetup, guided } = channelPresentation('facebook_messenger', messengerConnection);
    const bookingGuide = canManageClinic && messengerSetup?.calendarTest && !guided && messenger;
    const next = bookingGuide || canManageClinic && priority.map(status=>
      channelSteps.find(step=>step.link.dataset.connectionStatus===status)).find(Boolean);
    byId('clinic-connect-next').hidden = !next;
    if (!next) return;
    const [label, detail] = bookingGuide
      ? ['Open booking setup', 'Review your calendar and try a fictional appointment.']
      : connectClinicAction(next.channel,next.link.dataset.connectionStatus);
    byId('clinic-connect-next-title').textContent = bookingGuide ? 'Automatic booking' : setupChannelLabels[next.channel];
    byId('clinic-connect-next-detail').textContent = detail;
    const action = byId('clinic-connect-next-action');
    action.textContent = label;
    action.href = next.link.href;
    action.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      next.link.click();
    };
  }

  const journeyChannels = {
    website_chat: { label: 'Website chat', hint: 'Help visitors on your clinic website.', action: 'Open website setup' },
    facebook_messenger: { label: 'Facebook Messenger', hint: 'Reply to patients who message your Page.', action: 'Open Messenger setup' },
    ai_phone: { label: 'AI phone', hint: 'Catch calls your team can’t answer.', action: 'Open phone setup' }
  };

  function renderSetupJourney(locationId) {
    const userId = state.session?.user?.id;
    const key = 'eden-connect-journey:' + userId + ':' + locationId;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
    const available = Object.keys(journeyChannels);
    const plan = Array.isArray(saved?.plan) ? [...new Set(saved.plan.filter(channel => available.includes(channel)))] : [];
    const next = plan.includes(saved?.next) ? saved.next : plan[0];
    const trigger = byId('clinic-connect-next-action');
    byId('clinic-connect-next').hidden = false;
    byId('clinic-connect-next-title').textContent = 'Set up Eden';
    byId('clinic-connect-next-detail').textContent = next
      ? 'Continue with ' + journeyChannels[next].label + '.'
      : 'Choose where you’d like Eden to help first.';
    trigger.textContent = next ? 'Resume setup' : 'Start guided setup';
    trigger.href = '#clinic-connect-next';
    trigger.onclick = event => {
      event.preventDefault();
      openSetupJourney(trigger, key, plan, next);
    };
  }

  function openSetupJourney(trigger, key, savedPlan, savedNext) {
    const dialog = document.createElement('dialog');
    dialog.className = 'clinic-journey';
    dialog.setAttribute('aria-labelledby', 'clinic-journey-title');
    const heading = document.createElement('h2');
    heading.id = 'clinic-journey-title';
    heading.tabIndex = -1;
    const detail = document.createElement('p');
    const options = document.createElement('div');
    options.className = 'clinic-journey-options';
    const nav = document.createElement('div');
    nav.className = 'clinic-journey-nav';
    dialog.append(heading, detail, options, nav);
    let restoreFocus = true;
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (restoreFocus) trigger.focus({ preventScroll:true });
    }, { once:true });
    document.body.append(dialog);
    dialog.showModal();

    const available = Object.keys(journeyChannels);
    function screen(title, description, back) {
      heading.textContent = title;
      detail.textContent = description;
      options.replaceChildren();
      nav.replaceChildren();
      if (back) nav.append(channelButton('Back', back, true));
      nav.append(channelButton('Close', () => dialog.close(), true));
      heading.focus();
    }

    function choice(label, hint, action) {
      const button = channelButton(label, action, true);
      const description = document.createElement('small');
      description.textContent = hint;
      button.append(description);
      options.append(button);
    }

    function chooseGoal() {
      screen('Where should Eden help first?', 'You can add more channels whenever you’re ready.');
      for (const channel of available) {
        const { label, hint } = journeyChannels[channel];
        choice(label, hint, () => showNext([channel], channel, chooseGoal));
      }
      choice('All three', 'Choose which one to set up first.', () => chooseChannel(available, chooseGoal));
      choice('Not sure yet', 'Answer one question to find a starting point.', recommend);
      if (askEden) nav.prepend(channelButton('Help me set it up', showHelp, true));
    }

    function showHelp() {
      screen('Get help setting up Eden', 'Open Ask Eden and tell us which channels you want help with.', chooseGoal);
      options.append(channelButton('Open Ask Eden', () => {
        restoreFocus = false;
        dialog.close();
        askEden.open(trigger);
      }));
    }

    function recommend() {
      screen('Where do patients most often go unanswered?', 'Pick the one that happens most often.', chooseGoal);
      choice('On our website', 'Visitors leave before they get an answer.',
        () => showNext(['website_chat'], 'website_chat', recommend));
      choice('On Facebook', 'Messages wait while the clinic is busy.',
        () => showNext(['facebook_messenger'], 'facebook_messenger', recommend));
      choice('On the phone', 'Calls go unanswered during appointments or after hours.',
        () => showNext(['ai_phone'], 'ai_phone', recommend));
    }

    function chooseChannel(plan, back) {
      screen('Which channel should we set up first?', 'Your other choices stay in your setup plan.', back);
      for (const channel of plan) {
        const { label, hint } = journeyChannels[channel];
        choice(label, hint, () => showNext(plan, channel, () => chooseChannel(plan, back)));
      }
    }

    function showNext(plan, channel, back) {
      try { localStorage.setItem(key, JSON.stringify({ plan, next:channel })); } catch {}
      renderConnectClinic();
      const { label, hint, action } = journeyChannels[channel];
      const step = channelSteps.find(item => item.channel === channel);
      const bookingGuide = step.body.querySelector('.clinic-booking-guide');
      screen(label, bookingGuide
        ? 'Review your Page and calendar, then try a booking as a fictional patient.'
        : hint, back);
      if (plan.length > 1) {
        const remaining = plan.filter(item => item !== channel).map(item => journeyChannels[item].label);
        const queued = document.createElement('p');
        queued.textContent = 'Also in your plan · ' + remaining.join(', ');
        options.append(queued);
      }
      const go = channelButton(bookingGuide ? 'Open booking setup' : action, () => {
        restoreFocus = false;
        dialog.close();
        step.link.click();
        if (bookingGuide) {
          const title = bookingGuide.querySelector('h3');
          title.tabIndex = -1;
          title.focus({ preventScroll:true });
          bookingGuide.scrollIntoView({ block:'start' });
        }
      });
      options.append(go);
      if (plan.length > 1) nav.prepend(channelButton('Choose another channel', () => chooseChannel(plan, chooseGoal), true));
    }

    if (savedNext) showNext(savedPlan, savedNext, chooseGoal);
    else chooseGoal();
  }

  function channelPresentation(channel, connection, includeWorkspaceDetails = true) {
    const messengerSetup = includeWorkspaceDetails && channel === 'facebook_messenger' && messengerSetups.find(setup =>
      setup.accountId === byId('clinic-account').value && setup.locationId === byId('clinic-location').value);
    const guided = messengerSetup && Object.hasOwn(messengerSetup,'facts');
    const nextMessengerStep = messengerSetup?.selfService && messengerOnboardingStep(messengerSetup);
    if (nextMessengerStep) return {
      messengerSetup, guided, stage: 'messenger_setup',
      label: ['','Clinic details needed','Connect your Page','Ready to test','Test passed'][nextMessengerStep]
    };
    const needsFacts = guided && !messengerSetup.selfService && ['connected','verifying'].includes(connection?.status) &&
      !hasMessengerFacts(messengerSetup.facts);
    const pageLive = includeWorkspaceDetails && publishedWebsite && channel === 'website_chat' &&
      (!connection || ['requested','verifying'].includes(connection.status));
    return {
      messengerSetup, guided,
      label: messengerSetup?.selfService && messengerSetup.testPassed && connection?.status === 'verifying'
        ? 'Test passed' : needsFacts ? 'Facts needed' : channelStatus(channel,connection,pageLive),
      stage: needsFacts ? 'facts' : pageLive ? 'verifying' : connection?.status || 'unconfigured'
    };
  }

  function openInboxFilter(name) {
    openDailyWork();
    const filter = inboxFilters.find(button => button.dataset.filter === name);
    filter.click();
    const results = byId('clinic-inbox');
    results.tabIndex = -1;
    results.focus({preventScroll:true});
    results.scrollIntoView({block:'nearest'});
    void refreshActivity(true).catch(() => {});
  }

  function workspaceSupportLookup(question, topic) {
    const text = question.toLowerCase();
    if (/\b(?:export|download|change|edit|update|delete|cancel|reset)\b/.test(text)) return null;
    const continuing = /^(?:and|what about|how about)\b/.test(text) && topic?.lookup === 'inbox';
    if (continuing || /\b(?:how many|count|any|what needs|which inquiries need)\b/.test(text)) {
      const callbacks = /\bcallbacks?\b/.test(text);
      const today = /\btoday\b/.test(text);
      const channel = /\bmessenger\b/.test(text) ? 'facebook_messenger' :
        /\bwebsite chat\b/.test(text) ? 'website_chat' : /\bai phone\b/.test(text) ? 'ai_phone' : null;
      if (/\b(?:assigned to me|my assigned)\b/.test(text)) return {lookup:'inbox',key:'assigned',callbacks,channel,today};
      if (callbacks || /\b(?:unclaimed|needs? attention)\b/.test(text)) return {lookup:'inbox',key:'attention',callbacks,channel,today};
    }
    if (/\b(?:approved|saved|on file|does eden|do we have|our|my)\b/.test(text)) {
      const fields = [
        ['hours',/\b(?:opening |business )?hours\b/],
        ['address',/\baddress\b/],
        ['services',/\bservices\b/],
        ['bookingRules',/\bbooking instructions\b/]
      ];
      const match = fields.find(([, pattern])=>pattern.test(text));
      if (match) return {lookup:'facts',key:match[0]};
    }
    return null;
  }

  async function answerWorkspaceLookup({lookup,key,callbacks,channel,today}) {
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const clinic = state.locations.find(item=>item.id===locationId);
    const userId = state.session?.user?.id;
    if (!accountId || !clinic || !userId || loadedGeneration !== state.generation) {
      return {answer:'Choose a clinic location and wait for the workspace to load, then ask again.'};
    }
    const generation = state.generation;
    const current = () => state.session?.user?.id === userId && generation === state.generation &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    const changed = {answer:'The workspace changed during the check. Ask again for the current location.'};
    try {
      if (lookup === 'facts') {
        if (!canManageClinic) return {answer:'A clinic owner or admin can check approved facts in Clinic Profile.'};
        const {data,error} = await timedRead(state.client.rpc('workspace_clinic_facts',{p_location:locationId}));
        if (!current() || !canManageClinic) return changed;
        if (error) throw error;
        const label = {hours:'Opening hours',address:'Address',services:'Services',bookingRules:'Booking instructions'}[key];
        const value = typeof data?.[key] === 'string' ? data[key].trim() : '';
        return {
          clinicName:clinic.name, answer:label + ' in Clinic Profile: ' +
            (value ? value : 'No value is saved for this location.'),
          action:'Open Clinic Profile',onAction:()=>{ if (current() && canManageClinic) switchWorkspaceView('profile',true); }
        };
      }
      const query = '?' + new URLSearchParams({accountId,locationId});
      const [inbox, bookings, followups] = await timedRead(Promise.all([
        request('/clinic/inbox' + query + '&limit=100',{cache:'no-store'}),
        request('/clinic/bookings' + query,{cache:'no-store'}),
        getFollowups(accountId,locationId)
      ]));
      if (!current()) return changed;
      if ([...inbox, ...bookings].some(event => event.account_id !== accountId || event.location_id !== locationId)) {
        throw Error('Activity did not match the selected clinic.');
      }
      const day = today && new Intl.DateTimeFormat('en-CA',{timeZone:clinicTimeZone(locationId),dateStyle:'short'});
      const currentDate = day && day.format(Date.now());
      const events = mergeDailyActivity(inbox,bookings).filter(event =>
        (!callbacks || event.kind === 'call.followup_needed') && (!channel || event.channel === channel) &&
        (!day || (Number.isFinite(Date.parse(event.occurred_at)) && day.format(new Date(event.occurred_at)) === currentDate)));
      const match = inboxGroups(events,new Map(followups.map(row=>[row.event_key,row])),userId)[key];
      const label = key === 'assigned' ? 'assigned to you' : 'needing attention';
      const nouns = callbacks ? ['callback','callbacks'] : ['inquiry','inquiries'];
      const source = channel ? ' from ' + setupChannelLabels[channel] : '';
      return {
        clinicName:clinic.name, answer:match.length + ' ' + nouns[match.length === 1 ? 0 : 1] + source + ' ' + label +
          (today ? ' from today’s recent activity at this location.' : ' in recent Daily Action activity.'),
        topic:{lookup:'inbox'},
        action:key === 'assigned' ? 'Open Assigned to me' : 'Open Needs attention',
        onAction:()=>{ if (current()) openInboxFilter(key); }
      };
    } catch {
      return current() ? {answer:'I couldn’t check ' + (lookup === 'facts' ? 'Clinic Profile' : 'Daily Action') +
        ' for ' + clinic.name + '. Please try again.'} : changed;
    }
  }

  async function answerChannelStatus(channel, checkTest) {
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const userId = state.session?.user?.id;
    const clinic = state.locations.find(item => item.id === locationId);
    if (!accountId || !clinic || !userId) return {answer:'Choose a clinic location and ask me to check again.'};
    const current = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;

    const generation = state.generation;
    const displayedConnections = state.connections;
    try {
      const query = new URLSearchParams({accountId,locationId});
      const inScope = rows => Array.isArray(rows) &&
        rows.every(item => item.account_id === accountId && item.location_id === locationId);
      const [connections, recentInbox] = await Promise.all([
        timedRead(request('/clinic/connections?' + query,{cache:'no-store'})),
        checkTest ? timedRead(request('/clinic/inbox?' + query + '&limit=100',{cache:'no-store'})).catch(() => null) : null
      ]);
      if (!current()) return {answer:'The clinic location changed. Ask me again to check this location.'};
      if (!inScope(connections)) {
        throw Error('Connection response did not match the selected clinic.');
      }
      const connection = connections.find(item => item.channel === channel);
      const {label,stage} = channelPresentation(channel,connection,loadedGeneration === state.generation);
      const name = setupChannelLabels[channel];
      let message = stage === 'connected'
        ? 'If a test is missing, check Daily Action for an entry from ' + name + ' at this location.'
        : connectClinicAction(channel,stage)[1];
      let openTests = false;
      if (checkTest) {
        const inboxChecked = inScope(recentInbox);
        const received = inboxChecked && recentInbox.some(isMessengerSetupSample);
        message = received ? 'A Messenger setup test is visible in recent activity. Open Daily Action → Setup tests to check whether it’s the one you just sent.' :
          inboxChecked ? 'I don’t see a Messenger setup test in the recent activity. If you sent a regular message, look under All activity. If you used the setup test, check the linked Facebook Page and use Check for reply in Connect if it’s available.' :
          'I couldn’t check recent activity. Open Daily Action → Setup tests to look for the test, or use All activity if you sent a regular message.';
        openTests = received || stage === 'connected' || stage === 'verifying';
      }
      return {
        clinicName:clinic.name, answer:name + ': ' + label + '. ' + message,
        topic:{channel,checkTest},
        action:openTests ? 'Open Setup tests in Daily Action' : 'Open ' + name + ' in Connect',
        onAction:() => {
          if (!current()) return;
          if (openTests) {
            openInboxFilter('tests');
            return;
          }
          switchWorkspaceView('setup',true);
          if (generation === state.generation && loadedGeneration === generation &&
              displayedConnections === state.connections) {
            state.connections = connections;
            renderChannels();
            renderMessengerGuide();
          }
          channelSteps.find(step => step.channel === channel)?.link.click();
        }
      };
    } catch (error) {
      if (!current()) return {answer:'The clinic location changed. Ask me again to check this location.'};
      return {answer:error.status === 401 ? error.message :
        'I couldn’t check ' + setupChannelLabels[channel] + ' for ' + clinic.name + '. Try asking again in a moment.',
        topic:{channel,checkTest}};
    }
  }

  function renderChannels(steps = channelSteps) {
    for (const { channel, panel, heading, body, link, marker, badge, action, updated } of steps) {
      const connection = state.connections.find(item=>item.channel===channel);
      const {messengerSetup, guided, label, stage} = channelPresentation(channel,connection);
      const connected = stage === 'connected';
      badge.textContent = label;
      const updatedAt = new Date(connection?.updated_at || '');
      updated.hidden = !Number.isFinite(updatedAt.getTime());
      updated.textContent = updated.hidden ? '' : 'Updated '+updatedAt.toLocaleDateString(undefined,{timeZone:clinicTimeZone(byId('clinic-location').value)});
      badge.title = updated.textContent;

      link.dataset.connected = String(connected);
      badge.dataset.connected = link.dataset.connected;
      marker.textContent = connected ? '✓' : '○';
      link.dataset.connectionStatus = stage;
      action.textContent = connectClinicAction(channel,link.dataset.connectionStatus)[0];
      panel.hidden = false;
      if (guided) {
        body.replaceChildren();
        continue;
      }
      const row = document.createElement('div');
      row.className = 'clinic-channel';
      const detail = document.createElement('p');
      row.append(detail);
      if (channel==='website_chat') {
        detail.textContent = canManageClinic?'Start here to set up or resume your AI receptionist.':'A clinic owner or admin can open receptionist setup.';
        if (canManageClinic) row.append(channelButton('Set up AI receptionist',openWebsiteSetup));
        if (connection?.status==='requested' || (publishedWebsite && (!connection || connection.status==='verifying'))) {
          const note = document.createElement('small');
          note.className = 'clinic-connection-pending';
          note.textContent = publishedWebsite
            ? 'Your receptionist page is live. The first website request received in Daily Action verifies the inbox connection.'
            : 'The website inbox connection has yet to be verified.';
          detail.append(note);
        } else if (!connection && canManageClinic) {
          const extra = document.createElement('details');
          extra.className = 'clinic-website-connection';
          const title = document.createElement('summary');
          title.textContent = 'Already published? Connect it to your website';
          const description = document.createElement('p');
          description.textContent = 'Use this option when your receptionist is already published and you want to add it to your existing website.';
          extra.append(title,description,channelButton('Request website connection',button=>requestConnection(channel,button),true));
          row.append(extra);
        }
      } else if (channel==='ai_phone') {
        phoneSetup(row,detail,connection);
      } else if (messengerSetup) {
        const page = messengerSetup.clinicName || 'your Facebook Page';
        const verifying = connection?.status==='verifying';
        detail.textContent = verifying?(messengerSetup.calendarTest?'Facebook approved. Complete a test booking to check Messenger.':
          'Facebook approved. Send '+page+' a private test booking request, then check the connection.'):
          connected?'Connected to '+page+'.':messengerSetup.preconfigured?'Verify the Messenger connection to '+page+'.':
            'Choose '+page+' in Facebook and approve access.';
        if (!connected || !messengerSetup.preconfigured) {
          const actionLabel = verifying?'Check connection':connected?'Reconnect Messenger':
            messengerSetup.preconfigured?'Verify Messenger':'Connect Messenger';
          row.append(channelButton(actionLabel,
            button=>verifying?checkMessenger(button,messengerSetup):startMessenger(button,messengerSetup),true));
        }
        if ((verifying || (connected && messengerSetup.calendarTest)) && messengerSetup.pageUrl &&
            !(messengerSetup.calendarTest && canManageClinic)) {
          const testLink = document.createElement('a');
          testLink.href = messengerSetup.pageUrl;
          testLink.target = '_blank';
          testLink.rel = 'noopener noreferrer';
          testLink.textContent = messengerSetup.calendarTest?'Open '+page+' for the test':'Open Facebook Page';
          row.append(testLink);
          if (messengerSetup.calendarTest) {
            const instruction = document.createElement('small');
            instruction.className = 'clinic-connection-pending';
            instruction.textContent = 'Click Message and send “Start a new test booking”. Choose a time, reply Yes when asked, then check Daily Action for the confirmed test appointment.';
            detail.append(instruction);
          }
        }
      } else {
        detail.textContent = connected?'This location’s Facebook Page is connected.':
          connection?'Eden is preparing Facebook Page access for this location.':'Request Facebook Page setup for this location.';
        if (!connection && canManageClinic) row.append(channelButton('Request Messenger setup',button=>requestConnection(channel,button)));
      }
      const hadFocus = body.contains(document.activeElement);
      body.replaceChildren(row);
      if (channel === 'facebook_messenger' && messengerSetup?.calendarTest && canManageClinic) {
        body.append(bookingSetup(messengerSetup, connected || connection?.status === 'verifying'));
      }
      if (hadFocus) heading.focus({preventScroll:true});
    }
    channelNav.hidden = workspaceView !== 'setup';
    if (workspaceView === 'setup') workspaceHero.hidden = true;
    renderConnectClinic();
    renderOverviewConnections();
    renderClinicProfile();
  }

  function bookingStatus(event) {
    if (event.kind === 'booking.cancelled') return 'Cancelled';
    if (event.kind === 'booking.updated') return {
      CONFIRMED: 'Confirmed', RESCHEDULE_REQUESTED: 'Reschedule requested', AWAITING_CLINIC: 'Needs confirmation'
    }[event.status];
    return '';
  }

  function messengerInboxLink(details) {
    if (!/^\d{5,30}$/.test(details?.pageId || '')) return null;
    const url = new URL('https://business.facebook.com/latest/inbox/all/');
    url.searchParams.set('asset_id', details.pageId);
    const hasConversation = /^\d{5,30}$/.test(details.senderId || '');
    if (hasConversation) {
      url.searchParams.set('selected_item_id', details.senderId);
      url.searchParams.set('thread_type', 'FB_MESSAGE');
    }
    const link = document.createElement('a');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = hasConversation ? 'Open Messenger conversation' : 'Open Page inbox';
    return link;
  }

  function messengerConfirmation(event, latest, messengerLink, previousPanel) {
    if (event.channel !== 'facebook_messenger' || event.details?.demo === true ||
        latest?.action !== 'booked' || latest.recorded_action === 'cancelled' ||
        !Number.isFinite(Date.parse(latest.appointment_at))) return null;

    const href = messengerLink?.href || '';
    if (previousPanel?.dataset.appointmentAt === latest.appointment_at && previousPanel.dataset.messengerHref === href) {
      return previousPanel;
    }

    const time = new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZone: clinicTimeZone(event.location_id),
      timeZoneName: 'shortOffset'
    }).format(new Date(latest.appointment_at));

    const panel = document.createElement('div');
    panel.className = 'clinic-messenger-confirmation';
    panel.dataset.appointmentAt = latest.appointment_at;
    panel.dataset.messengerHref = href;
    const message = 'Hi! Your appointment is confirmed for ' + time +
      '. Please reply here if you need to change your appointment. We look forward to seeing you!';
    const draft = document.createElement('textarea');
    draft.setAttribute('aria-label', 'Messenger confirmation reply');
    draft.readOnly = true;
    draft.rows = 3;
    draft.value = message;
    draft.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'clinic-appointment-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'clinic-secondary';
    const copyLabel = href ? 'Copy reply & open Messenger' : 'Copy reply';
    copy.textContent = copyLabel;
    const feedback = document.createElement('small');
    feedback.setAttribute('role', 'status');
    if (messengerLink) messengerLink.hidden = true;
    copy.addEventListener('click', async () => {
      if (copy.disabled) return;
      copy.disabled = true;
      copy.textContent = 'Copying…';
      feedback.textContent = '';
      let messengerTab;
      try {
        const copying = navigator.clipboard.writeText(message);
        if (href) {
          messengerTab = window.open('about:blank', '_blank');
          if (messengerTab) messengerTab.opener = null;
        }
        await copying;
      } catch {
        messengerTab?.close();
        copy.textContent = copyLabel;
        draft.hidden = false;
        if (messengerLink) messengerLink.hidden = false;
        draft.focus();
        draft.select();
        feedback.textContent = 'Text selected. Press ⌘C or Ctrl+C to copy it.';
        return;
      } finally {
        copy.disabled = false;
      }
      draft.hidden = true;
      if (messengerTab?.closed) messengerTab = null;
      if (messengerLink) messengerLink.hidden = Boolean(messengerTab);
      copy.textContent = 'Copied';
      feedback.textContent = messengerTab ? 'Paste and send in Messenger.' :
        href ? 'Open Messenger, then paste and send.' : 'Reply copied to the clipboard.';
      messengerTab?.location.replace(href);
    });
    actions.append(copy);
    if (messengerLink) actions.append(messengerLink);
    panel.append(actions, feedback, draft);
    return panel;
  }

  function patientName(details) {
    return typeof details?.patientName === 'string' ? details.patientName.trim() : '';
  }

  function appendPatientDetails(row, details) {
    const name = patientName(details);
    if (name) {
      const line = document.createElement('small');
      line.textContent = 'Name · ' + name;
      row.append(line);
    }
    const contact = typeof details?.contact === 'string' ? details.contact.trim() : '';
    if (!contact) return;

    const email = /^([a-z0-9._%+-]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(contact);
    const phone = contact.replace(/[(). -]/g, '');
    const isPhone = /^\+?\d{7,15}$/.test(phone);
    const line = document.createElement('small');
    if (email || isPhone) {
      line.textContent = email ? 'Email · ' : 'Phone · ';
      const link = document.createElement('a');
      link.href = email ? 'mailto:' + encodeURIComponent(email[1]) + '@' + email[2] : 'tel:' + phone;
      link.textContent = contact;
      line.append(link);
    } else {
      line.textContent = 'Contact · ' + contact;
    }
    row.append(line);
  }

  function renderInboxEvents(events, fallback) {
    const container = byId('clinic-inbox');
    if (!events.length) return empty(container, fallback);
    const previousRows = new Map([...container.children].map(row => [row.dataset.eventKey,row]));
    container.replaceChildren();
    for (const event of events) {
      const row = document.createElement('article'); row.className = 'clinic-event clinic-inbox-card';
      const previous = previousRows.get(event.event_key);
      if (event.event_key) {
        row.dataset.eventKey = event.event_key;
        row.tabIndex = -1;
      }
      const title = document.createElement('strong'); title.textContent = event.summary || event.kind || 'Activity';
      const needsFollowup = followupKinds.includes(event.kind) && event.event_key;
      const messengerTask = event.channel === 'facebook_messenger' && Boolean(event.details?.messengerRequestAction);
      const setupSample = isMessengerSetupSample(event);
      if (setupSample) title.textContent = 'Latest Messenger setup test';
      const latest = state.followups.get(event.event_key);
      const cancelled = latest?.recorded_action === 'cancelled';
      const ownClaim = latest?.action === 'claimed' && latest.actor_user_id === state.session?.user?.id;
      const assigneeName = clinicTeam.get(latest?.actor_user_id);
      const visit = clinicVisits.get(event.event_key);
      const statusLabel = visit ? 'Visit completed' : setupSample ? 'Setup test' : cancelled ? 'Cancelled' : needsFollowup ? ({
        booked: 'Booked',
        claimed: ownClaim ? 'Assigned to you' : 'Assigned to ' + (assigneeName || 'teammate'),
        handled: 'Handled'
      }[latest?.action] || {
        'call.followup_needed': 'Needs callback',
        'booking.requested': 'Needs confirmation',
        'inquiry.followup_needed': 'Needs staff reply'
      }[event.kind]) : bookingStatus(event);
      const heading = document.createElement('div');
      heading.className = 'clinic-event-heading';
      heading.append(title);
      if (statusLabel) {
        const badge = document.createElement('span');
        badge.className = 'clinic-event-status';
        if (['Booked', 'Confirmed', 'Visit completed'].includes(statusLabel)) badge.dataset.status = 'confirmed';
        if (statusLabel.startsWith('Needs ')) badge.dataset.status = 'attention';
        if (statusLabel === 'Cancelled') badge.dataset.status = 'cancelled';
        badge.textContent = statusLabel;
        heading.append(badge);
      }
      const meta = document.createElement('small');
      meta.className = 'clinic-inbox-meta';
      const appointmentTime = Date.parse(latest?.appointment_at || event.details?.appointmentAt);
      const showAppointment = ['Booked', 'Confirmed', 'Visit completed'].includes(statusLabel) &&
        Number.isFinite(appointmentTime);
      const timeZone = event.details?.calendarEventId ? 'Asia/Manila' : clinicTimeZone(event.location_id);
      meta.textContent = [bookingSourceLabels[event.channel] || event.channel,
        statusLabel ? null : event.status,
        showAppointment ? 'Appointment ' + new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium', timeStyle: 'short', timeZone
        }).format(appointmentTime) + (event.details?.calendarEventId ? ' (Philippine time)' : '') :
        event.occurred_at && new Date(event.occurred_at).toLocaleString(undefined, {
          dateStyle: 'medium', timeStyle: 'short', timeZone
        })].filter(Boolean).join(' · ');
      row.append(heading, meta);
      if (setupSample) {
        const note = document.createElement('small');
        note.textContent = 'Fictional setup test · No appointment created';
        row.append(note);
      } else if (needsFollowup) {
        const details = document.createElement('details');
        details.className = 'clinic-inbox-detail';
        details.open = previous?.querySelector('.clinic-inbox-detail')?.open || false;
        const summary = document.createElement('summary');
        summary.textContent = 'Inquiry details';
        details.append(summary);
        const topics = Array.isArray(event.details?.topics)
          ? event.details.topics.filter(topic => typeof topic === 'string' && topic.trim()).slice(0, 3) : [];
        if (event.details?.service && (event.kind !== 'inquiry.followup_needed' || !topics.length)) {
          const service = document.createElement('p');
          service.className = 'clinic-inbox-subject';
          service.textContent = event.details.service;
          row.append(service);
        }
        const serviceLabel = typeof event.details?.service === 'string' ? event.details.service.toLowerCase() : '';
        const additionalTopics = event.kind === 'inquiry.followup_needed' ? topics :
          topics.filter(topic => topic.toLowerCase() !== serviceLabel);
        if (additionalTopics.length) {
          const line = document.createElement('small');
          line.textContent = 'Topics · ' + additionalTopics.join(', ');
          details.append(line);
        }
        if (event.details?.requestedTime) {
          const timing = document.createElement('small');
          timing.textContent = 'Requested time · ' + event.details.requestedTime;
          row.append(timing);
        }
        if (event.details?.demo !== true) appendPatientDetails(details, event.details);
        const alert = document.createElement('small');
        const alertLabels = {
          sent: 'Email alert: sent to provider',
          pending: 'Email alert: pending',
          sending: 'Email alert: sending',
          retry: 'Email alert: retry pending',
          failed: 'Email alert: delivery failed',
          not_configured: 'Email alert: no destination configured'
        };
        alert.textContent = event.details?.demo === true ? 'Fictional sample · No patient or email notification' :
          alertLabels[event.notification_state] || 'Email alert: status unavailable';
        if (event.channel !== 'staff_booking') details.append(alert);
        const messengerLink = event.channel === 'facebook_messenger' && messengerInboxLink(event.details);
        const confirmation = messengerConfirmation(event, latest, messengerLink, previous?.querySelector('.clinic-messenger-confirmation'));
        if (messengerLink && !confirmation) {
          const line = document.createElement('small');
          line.append(messengerLink);
          details.append(line);
        }
        const originalKey = event.details?.relatedRequestKey;
        if (messengerTask && originalKey && dailyEvents.some(item => item.event_key === originalKey)) {
          const original = document.createElement('button');
          original.type = 'button';
          original.className = 'clinic-secondary';
          original.textContent = 'Open original request';
          original.addEventListener('click', () => openBookedActivity(originalKey, false, 'all'));
          const line = document.createElement('small');
          line.append(original);
          details.append(line);
        }
        if (latest?.appointment_at && !showAppointment) {
          const appointment = document.createElement('small');
          const timeZone = clinicTimeZone(event.location_id);
          appointment.textContent = 'Appointment · ' + new Date(latest.appointment_at).toLocaleString(undefined, {
            year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
            timeZone, timeZoneName: 'short'
          });
          row.append(appointment);
        }
        const hasVisitControls = visitRecordsAvailable && latest?.action === 'booked' && event.details?.demo !== true &&
          latest.appointment_at && Date.parse(latest.appointment_at) <= Date.now();
        if (hasVisitControls) {
          ClinicRescue.visitControls(row, {event, latest, visit, events:dailyEvents, client:state.client,
            currency:state.visitCurrency,timezone:clinicTimeZone(event.location_id),
            refresh:() => refreshActivity()});
        }
        const actions = visit ? [] : cancelled ? [['restored', 'Restore booking']] :
          latest?.action === 'booked' ? [['rescheduled', 'Change time'], ['cancelled', 'Cancel booking']] :
          latest?.action === 'claimed' ? (ownClaim ? [
            ...(messengerTask ? [] : [['booked', 'Confirm booking']]),
            ['reopened', 'Release assignment'], ['handled', 'Mark handled']
          ] : []) :
          latest?.action === 'handled' ? [['reopened', 'Reopen']] :
          [['claimed', 'Assign to me'], ['handled', 'Mark handled']];
        if (!messengerTask && (!latest || latest.action === 'reopened') && event.kind === 'booking.requested') {
          actions.unshift(['booked', 'Confirm booking']);
        }
        const canAssign = !latest || ['claimed', 'reopened'].includes(latest.action);
        if (canManageClinic && canAssign) {
          if (assignmentOptions(latest).length) {
            actions.push(['assign', latest?.action === 'claimed' ? 'Reassign' : 'Assign to teammate']);
          } else if (clinicTeamAvailable && isClinicOwner && clinicTeam.size === 1) {
            actions.push(['invite', 'Invite a teammate']);
          } else if (!clinicTeamAvailable) {
            const note = document.createElement('small');
            note.textContent = 'Team list unavailable. Refresh to try again.';
            details.append(note);
          }
        }
        if (actions.length) {
          const controls = document.createElement('div');
          controls.className = 'clinic-inbox-controls';
          const more = document.createElement('details');
          more.className = 'clinic-inbox-more';
          more.open = previous?.querySelector('.clinic-inbox-more')?.open || false;
          const moreLabel = document.createElement('summary');
          moreLabel.textContent = 'More actions';
          const secondary = document.createElement('div');
          more.append(moreLabel,secondary);
          for (const [index,[action,label]] of actions.entries()) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'clinic-followup-button';
            const primary = index === 0 && !hasVisitControls;
            if (!primary) button.classList.add('clinic-secondary');
            button.textContent = label;
            button.addEventListener('click', () => {
              if (['booked', 'rescheduled', 'cancelled', 'restored'].includes(action)) {
                showAppointmentEditor(event, controls, button, action, latest);
              } else if (action === 'assign') showAssignmentEditor(event, latest, controls, button);
              else if (action === 'invite') openTeammateInvite();
              else updateFollowup(event, action, controls);
            });
            (primary ? controls : secondary).append(button);
          }
          if (secondary.childElementCount) controls.append(more);
          row.append(controls);
        }
        if (details.childElementCount > 1) row.append(details);
        if (confirmation) row.append(confirmation);
      } else if (event.details?.demo !== true && ['booking.updated', 'booking.cancelled'].includes(event.kind)) {
        appendPatientDetails(row, event.details);
      }
      container.append(row);
    }
  }

  function clinicTimeZone(locationId) {
    const timezone = state.locations.find(location => location.id === locationId)?.timezone;
    try {
      return new Intl.DateTimeFormat(undefined, { timeZone: timezone }).resolvedOptions().timeZone;
    } catch {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    }
  }

  byId('clinic-daily-attention').addEventListener('click', () => {
    const filter = inboxFilters.find(button=>button.dataset.filter==='attention');
    filter.click();
    filter.focus();
  });

  function inboxGroups(events, followups, userId) {
    const activity = events.filter(event => !isMessengerSetupSample(event));
    const attention = activity.filter(event => {
      if (!event.event_key || !followupKinds.includes(event.kind)) return false;
      const action = followups.get(event.event_key)?.action;
      return !action || action === 'reopened';
    });
    const assigned = activity.filter(event => {
      const latest = followups.get(event.event_key);
      return latest?.action === 'claimed' && latest.actor_user_id === userId;
    });
    const booked = activity.filter(event => {
      const followup = followups.get(event.event_key);
      return followup?.recorded_action !== 'cancelled' &&
        (followup?.action === 'booked' || bookingStatus(event) === 'Confirmed');
    });
    const latestTest = events.find(isMessengerSetupSample);
    return {activity,attention,assigned,booked,latestTest};
  }

  function renderDailyInbox(targetKey) {
    const {activity,attention,assigned,booked,latestTest} = inboxGroups(dailyEvents,state.followups,state.session?.user?.id);
    const urgent = new Set(attention);
    byId('clinic-attention-count').textContent = String(attention.length);
    const missedCalls = attention.filter(event=>event.kind==='call.followup_needed').length;
    byId('clinic-home-attention').textContent = missedCalls===attention.length && missedCalls
      ? missedCalls + (missedCalls===1 ? ' missed call needs a callback' : ' missed calls need a callback')
      : attention.length ? attention.length + (attention.length===1 ? ' inquiry needs attention' : ' inquiries need attention')
      : 'No inquiries need attention';
    renderWorkspaceAlerts(activity, attention, booked);
    const views = {
      all: [[...attention,...activity.filter(event=>!urgent.has(event))], 'No activity yet for this location.'],
      attention: [attention, 'No unclaimed inquiries need follow-up.'],
      assigned: [assigned, 'No inquiries are assigned to you.'],
      booked: [booked, 'No confirmed bookings in recent activity.'],
      tests: [latestTest ? [latestTest] : [], 'No Messenger setup tests in recent activity for this location. This filter shows results from private setup tests. Check All activity for regular Messenger inquiries.']
    };
    for (const button of inboxFilters) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === inboxFilter));
      if (button.dataset.filter === 'attention') button.textContent = 'Needs attention (' + attention.length + ')';
    }
    const [events, fallback] = views[inboxFilter];
    if (targetKey) {
      const index = events.findIndex(event => event.event_key === targetKey);
      if (index >= 0) inboxPa