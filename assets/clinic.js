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
  const messengerFragment = '#messenger-return&';
  const messengerParams = location.origin === 'https://codex-harborlight-visit-foll.clinicnet-web.pages.dev' &&
    location.hash.startsWith(messengerFragment) ? new URLSearchParams(location.hash.slice(messengerFragment.length)) : query;
  let messengerReturn = messengerParams.get('state')?.startsWith('eden-messenger.') ? {
    state: messengerParams.get('state'), code: messengerParams.get('code')
  } : null;
  let googleReturn = window.edenClinicPreview && query.get('state')?.startsWith('eden-google.') ? {
    state: query.get('state'), code: query.get('code')
  } : null;
  let googleSelection;
  if (messengerReturn || googleReturn) history.replaceState(null, '', location.pathname);
  let ownerSetup = receiveOwnerSetup();
  let importedLocation;
  let messengerSetupAvailable = false;
  let messengerOnboardingCheckAvailable = false;
  const autoStartedMessengerChecks = new Set();
  const welcomeReviews = new Map();
  const welcome = byId('clinic-welcome');
  let welcomeOpenedFor;
  let welcomeAccount;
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
  let staffMessengerConfirmationAvailable = false;
  let messengerBookingConfirmationAvailable = false;
  let clinicFactReviewAvailable = false;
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
  let publishedWebsiteUrl = null;
  let clinicVisits = new Map();
  let visitRecordsAvailable = false;

  const setupChannelLabels = { website_chat: 'AI Receptionist Chat', facebook_messenger: 'AI Facebook Messenger', ai_phone: 'AI Phone' };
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
  let bookingToastTimer;
  function announceBooking() {
    const toast = byId('clinic-booking-toast');
    clearTimeout(bookingToastTimer);
    const label = document.createElement('span');
    label.textContent = 'Appointment booked.';
    toast.innerHTML = workspaceIcon('check');
    toast.append(label);
    bookingToastTimer = setTimeout(() => toast.replaceChildren(), 5500);
  }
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
      if (['/clinic/messenger/choose-page', '/clinic/messenger/activate', '/clinic/messenger/test', '/clinic/messenger/facts'].includes(path)) {
        const result = await response.json().catch(() => ({}));
        throw Object.assign(Error(result.message || (path === '/clinic/messenger/test' && response.status === 409
          ? 'Check your Page connection and saved clinic details before trying again.'
          : 'Messenger setup could not continue. Try again.')), { status: response.status });
      }
      if (path === '/clinic/messenger/finish' && response.status === 422) {
        throw Error('Eden couldn’t connect a Page. Try again with the Facebook profile that manages it. If Facebook offers previous settings, choose Edit settings and add your clinic’s Page. Keep any Pages you already use selected.');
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
    if (!accounts.length) {
      status(hasOperations ? 'Choose an approved Eden workspace below.' : 'You are signed in. Create your first workspace.');
      if (!hasOperations && welcomeOpenedFor !== state.session?.user?.id) {
        welcomeOpenedFor = state.session.user.id;
        openClinicWelcome();
      }
      return;
    }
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
        .eq('account_id', accountId).eq('user_id', state.session.user.id).maybeSingle(),
      messengerSetupAvailable ? request('/clinic/messenger/setups?accountId=' + encodeURIComponent(accountId))
        .catch(() => []) : []
    ]));
    if (generation !== state.generation) return;
    if (membership.error) throw membership.error;
    state.locations = locations;
    canManageClinic = ['owner', 'admin'].includes(membership?.data?.role);
    isClinicOwner = membership?.data?.role === 'owner';
    renderMessengerPauseSetting();
    show('clinic-team-invite', isClinicOwner && locations.length > 0);
    show('clinic-invite-link', false);
    byId('clinic-invite-url').value = '';
    messengerSetups = setups.map(setup => ({ ...setup, accountId }));
    if (!messengerSetupAvailable && canManageClinic && legacyMessengerConnect?.accountId === accountId) {
      messengerSetups = [legacyMessengerConnect];
    }
    selectOptions(byId('clinic-location'), locations, preferredLocation || byId('clinic-location').value, 'name');
    loadAlertEmail();
    await loadActivity(false, generation);
  }

  function selectedMessengerGuide() {
    return state.session && messengerSetups.find(setup => Object.hasOwn(setup, 'facts') &&
      setup.accountId === byId('clinic-account').value && setup.locationId === byId('clinic-location').value);
  }

  function receiveOwnerSetup() {
    const fromOwnerPage = location.hash.startsWith('#' + ownerSetupKey + '=');
    const parameter = fromOwnerPage && new URLSearchParams(location.hash.slice(1)).get(ownerSetupKey);
    if (fromOwnerPage) history.replaceState(null, '', location.pathname + location.search + '#clinic-channel-facebook_messenger');
    try {
      const raw = fromOwnerPage ? parameter : sessionStorage.getItem(ownerSetupKey);
      if (!raw || raw.length > 8000) return null;
      const { accountId, locationId, clinic, at, facts } = JSON.parse(raw);
      if (typeof accountId !== 'string' || !workspaceId.test(accountId) ||
          typeof locationId !== 'string' || !workspaceId.test(locationId)) return null;
      if (typeof clinic !== 'string' || !clinic.trim() || clinic.length > 120 || !Number.isFinite(at) ||
          Date.now() - at > ownerSetupLifetime || at - Date.now() > 60000 || !facts) return null;
      const allowed = {};
      for (const name of ['services', 'hours', 'address', 'bookingRules', 'language']) {
        const value = facts[name];
        if (typeof value !== 'string' || value.length > (name === 'language' ? 120 : 900)) return null;
        allowed[name] = value;
      }
      if (!['request', 'information'].includes(facts.bookingMode)) return null;
      allowed.bookingMode = facts.bookingMode;
      const details = { accountId, locationId, clinic, at, facts: allowed };
      if (fromOwnerPage) sessionStorage.setItem(ownerSetupKey, JSON.stringify(details));
      return details;
    } catch { return null; }
  }

  function clearOwnerSetup() {
    ownerSetup = null;
    importedLocation = null;
    try { sessionStorage.removeItem(ownerSetupKey); } catch { /* Continue without storage. */ }
  }

  function ownerSetupFor(setup) {
    if (ownerSetup && Date.now() - ownerSetup.at > ownerSetupLifetime) clearOwnerSetup();
    return ownerSetup && setup && ownerSetup.accountId === setup.accountId &&
      ownerSetup.locationId === setup.locationId ? ownerSetup : null;
  }

  function suggestedMessengerCurrency(address = '') {
    if (/\b(Philippines|Cebu|Manila|Quezon City|Davao|Iloilo)\b/i.test(address)) return 'PHP';
    if (/\b(Thailand|Bangkok|Pattaya|Chiang Mai|Phuket)\b/i.test(address)) return 'THB';
    return '';
  }

  function fillMessengerFacts(facts) {
    for (const field of factsForm.querySelectorAll('[name]')) {
      field.value = facts?.[field.name] || (field.name === 'bookingMode' ? 'request' : '');
    }
    delete factsForm.elements.currency.dataset.chosen;
    factsForm.elements.currency.value = facts?.currency ?? suggestedMessengerCurrency(facts?.address);
    byId('clinic-messenger-extra-details').open = Boolean(facts?.additionalDetails);
  }

  factsForm.elements.address.addEventListener('change', () => {
    const { address, currency } = factsForm.elements;
    if (!currency.value && currency.dataset.chosen !== 'true') currency.value = suggestedMessengerCurrency(address.value);
  });
  factsForm.elements.currency.addEventListener('change', event => {
    event.currentTarget.dataset.chosen = 'true';
  });

  function messengerGuideStatus(message = '', kind = 'info') {
    const note = byId('clinic-messenger-guide-status');
    note.textContent = message;
    note.dataset.kind = kind;
    note.hidden = !message;
  }

  function isMessengerSetupSample(event) {
    return event.channel === 'facebook_messenger' && event.details?.demo === true &&
      Boolean(event.details.messengerSetupTestId);
  }

  function latestMessengerSetupTest(inbox, setup, testId) {
    if (!setup) return;
    return inbox.find(event => isMessengerSetupSample(event) &&
      event.account_id === setup.accountId && event.location_id === setup.locationId &&
      (!testId || event.details.messengerSetupTestId === testId) &&
      (!setup.pageUrl || setup.pageUrl.endsWith('/' + event.details.pageId)));
  }

  function receivedSetupTest() {
    return latestMessengerSetupTest(guideInbox, selectedMessengerGuide(), setupTest?.testId);
  }

  function messengerTestComplete() {
    const setup = selectedMessengerGuide();
    if (setup?.selfService) return setup.testPassed && (!setupTest || Boolean(receivedSetupTest()));
    return state.connections.some(row => row.channel === 'facebook_messenger' && row.status === 'connected') &&
      Boolean(receivedSetupTest());
  }

  function hasMessengerFacts(facts) {
    return ['services','hours','address','bookingRules'].every(name=>
      typeof facts?.[name] === 'string' && facts[name].trim());
  }

  function messengerTestChat(setup) {
    if (/^\d{5,30}$/.test(String(setup.pageId || ''))) return 'https://m.me/' + setup.pageId;
    let page;
    try { page = new URL(setup.pageUrl); }
    catch { return ''; }
    if (page.origin !== 'https://www.facebook.com') return '';
    const pageId = page.pathname === '/profile.php' ? page.searchParams.get('id') :
      /^\/(\d{5,30})\/?$/.exec(page.pathname)?.[1];
    return /^\d{5,30}$/.test(pageId) ? 'https://m.me/' + pageId : '';
  }

  function messengerOnboardingStep(setup) {
    if (setup.selfServiceStatus === 'connected') return 0;
    if (!setup.webhookVerified) return 1;
    if (!hasMessengerFacts(setup.facts)) return 2;
    if (!setup.testPassed) return 3;
    return 4;
  }

  function focusMessengerNextAction(setup) {
    if (!setup?.selfService) return;
    const step = messengerOnboardingStep(setup);
    if (step === 1) {
      const form = byId('clinic-messenger-page-choice');
      const choice = form.hidden ? null : form.querySelector('label:not([hidden]) select, button[type="submit"]');
      (choice || byId('clinic-messenger-connect')).focus();
    } else if (step === 2) {
      factsForm.querySelector('textarea').focus();
    } else if (step === 3) {
      byId('clinic-messenger-start-test').focus();
    } else if (step === 4) {
      byId('clinic-messenger-activate').focus();
    }
  }

  function renderMessengerTestResult(test, resultStep, locationId) {
    const testResult = byId('clinic-messenger-test-result');
    if (!resultStep.contains(testResult)) resultStep.append(testResult);
    testResult.hidden = !test;
    if (testResult.dataset.event !== (test?.event_key || '')) {
      testResult.open = false;
      testResult.dataset.event = test?.event_key || '';
    }
    if (test) {
      const receivedAt = Date.parse(test.occurred_at);
      const date = Number.isFinite(receivedAt) ? new Date(receivedAt).toLocaleString(undefined, {
        timeZone:clinicTimeZone(locationId), dateStyle:'medium', timeStyle:'short'
      }) : '';
      testResult.querySelector('p').textContent = 'Sample request received' + (date ? ' · ' + date : '.');
    }
  }

  function renderMessengerGuide({ resetFacts = false } = {}) {
    const setup = selectedMessengerGuide();
    guide.hidden = !setup;
    show('clinic-messenger-steps', setup);
    if (!setup) {
      show('clinic-messenger-import', false);
      return;
    }
    const factsReady = hasMessengerFacts(setup.facts);
    show('clinic-messenger-find-facts', clinicFactReviewAvailable && canManageClinic && !factsReady);
    const newLocation = guideLocation !== setup.locationId;
    const draft = ownerSetupFor(setup);
    if (newLocation || resetFacts) {
      if (newLocation) {
        setupTest = testReturn?.accountId === setup.accountId && testReturn.locationId === setup.locationId
          ? { testId: testReturn.testId, opened: true } : null;
        importedLocation = null;
      }
      guideLocation = setup.locationId;
      const prefill = newLocation && !setup.facts && draft;
      if (prefill) importedLocation = setup.locationId;
      fillMessengerFacts(prefill ? draft.facts : setup.facts);
      factsForm.hidden = factsReady;
      messengerGuideStatus();
    }
    const connection = state.connections.find(row => row.channel === 'facebook_messenger');
    const selfService = Boolean(setup.selfService);
    const connected = selfService ? setup.selfServiceStatus === 'connected' : connection?.status === 'connected';
    const authorized = selfService ? setup.webhookVerified : connected || connection?.status === 'verifying';
    const paused = state.accounts.find(row => row.id === setup.accountId)?.messenger_paused;
    guide.dataset.guided = String(selfService && !connected);
    const guideTitle = byId('clinic-messenger-title');
    guideTitle.textContent = selfService && !connected ? 'Messenger setup' : connected ? 'Manage Messenger' : 'Set up Messenger';
    guideTitle.classList.toggle('sr-only', selfService && !connected);
    show('clinic-messenger-connected-status', selfService && authorized && !connected);
    const ready = authorized && factsReady;
    const steps = messengerSteps;
    const test = ready ? receivedSetupTest() : null;
    const waiting = Boolean(ready && setupTest && !test && (!setupTest.expiresAt || setupTest.expiresAt > Date.now()));
    const activeStep = selfService ? (waiting && !connected ? 3 : messengerOnboardingStep(setup)) : 0;
    const checks = byId('clinic-messenger-onboarding-check');
    const checksParent = activeStep === 4 ? byId('clinic-messenger-launch-step') : steps[2];
    if (checks.parentElement !== checksParent) checksParent.append(checks);
    checks.hidden = !messengerOnboardingCheckAvailable || !ready;
    const checkRevision = setup.locationId + ':' + (setup.facts?.profileApprovedAt || '');
    if (checks.dataset.revision !== checkRevision) {
      checks.dataset.revision = checkRevision;
      byId('clinic-messenger-check-status').textContent = '';
      byId('clinic-messenger-check-results').replaceChildren();
    }
    if (!checks.hidden && selfService && !connected && setup.facts?.profileApprovedAt &&
        !autoStartedMessengerChecks.has(checkRevision) && !byId('clinic-messenger-run-check').disabled) {
      autoStartedMessengerChecks.add(checkRevision);
      void runMessengerOnboardingCheck();
    }
    if (messengerStepList.dataset.selfService !== String(selfService)) {
      messengerStepList.dataset.selfService = String(selfService);
      const launchStep = byId('clinic-messenger-launch-step');
      const activate = byId('clinic-messenger-activate');
      (selfService ? launchStep.querySelector('.clinic-messenger-actions') : steps[0]).append(activate);
      if (selfService) steps[0].before(steps[1]);
      else steps[1].before(steps[0]);
    }
    const orderedSteps = selfService ? [steps[1], steps[0], steps[2]] : steps.slice(0, 3);
    for (const [index, step] of orderedSteps.entries()) {
      const current = activeStep === index + 1;
      step.hidden = Boolean(activeStep && !current);
      if (current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    steps[0].querySelector('h3').textContent = selfService ? 'Confirm your clinic details' : 'Confirm clinic facts';
    steps[2].querySelector('h3').textContent = selfService ? 'Try a test booking' : 'Test your Messenger reply';
    renderMessengerPageChoice(setup);
    const choosingPage = selfService && activeStep === 1 && !byId('clinic-messenger-page-choice').hidden;
    steps[1].querySelector('h3').hidden = choosingPage;
    show('clinic-messenger-launch-step', activeStep === 4);
    show('clinic-messenger-activate', activeStep === 4);
    const patientRepliesOn = selfService && connected && !paused;
    const pageLabel = byId('clinic-messenger-page');
    pageLabel.classList.toggle('clinic-live-label', !activeStep && patientRepliesOn);
    pageLabel.textContent = activeStep
      ? 'Step ' + activeStep + ' of 4 · ' + setup.clinicName
      : paused ? 'Messenger automation paused · ' + setup.clinicName
      : selfService && connected ? 'Patient replies are on · ' + setup.clinicName
      : 'Facebook Page · ' + setup.clinicName;
    byId('clinic-messenger-facts-save').textContent = activeStep === 2 ? 'Save and continue' : 'Confirm clinic facts';
    for (const [step, label, done] of [
      [steps[0], factsReady ? 'Saved' : 'Required', factsReady],
      [steps[1], authorized ? 'Authorized' : factsReady ? 'Ready to authorize' : 'After clinic facts', authorized],
      [steps[2], selfService && setup.testPassed ? 'Test passed' : connected ? 'Connected' : ready ? 'Ready to test' : 'After authorization', connected || setup.testPassed]
    ]) {
      let badge = step.querySelector('.clinic-connect-stage');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'clinic-connect-stage';
        step.querySelector('h3').after(badge);
      }
      badge.hidden = Boolean(activeStep);
      badge.textContent = label;
      const showLive = step === steps[2] && setup.testPassed && patientRepliesOn && !activeStep;
      if (showLive) {
        const live = document.createElement('span');
        live.className = 'clinic-live-label';
        live.textContent = 'Patient replies are on';
        badge.append(live);
      }
      badge.dataset.connected = String(done);
    }
    const complete = selfService ? setup.testPassed && (!setupTest || Boolean(test)) : connected && Boolean(test);
    const expired = setupTest?.expiresAt && setupTest.expiresAt <= Date.now();
    const canSend = waiting && !test && setupTest.message;
    const opened = waiting && setupTest.opened;
    show('clinic-messenger-import', draft && !importedLocation && (!activeStep || activeStep === 2));
    if (draft) {
      byId('clinic-messenger-import-help').textContent = 'Review the details from ' + draft.clinic +
        ' before saving them for Messenger.';
    }
    show('clinic-messenger-edit-facts', factsReady && factsForm.hidden);
    byId('clinic-messenger-facts-help').textContent = importedLocation ?
      'Review this copy from Website Chat before saving it for Messenger. Future edits are saved separately in each channel.' :
      factsReady ? 'These details apply to Messenger.' :
      'Add the details Eden should use when replying on Messenger.';
    byId('clinic-messenger-edit-facts').setAttribute('aria-expanded', String(!factsForm.hidden && !importedLocation));
    byId('clinic-messenger-use-import').setAttribute('aria-expanded', String(!factsForm.hidden && Boolean(importedLocation)));
    show('clinic-messenger-cancel-facts', factsReady || importedLocation);
    byId('clinic-messenger-connect-help').textContent = authorized ?
      (connected ? (complete ? 'Your Facebook Page is connected.' :
        'Your Facebook Page is connected. You can go straight to the reply test.') :
        'Facebook approved access. Verify delivery in step 3.') :
      (factsReady ? 'Connect ' + setup.clinicName + ' so Eden can receive and reply to its Messenger messages.' :
        'Confirm your clinic facts first.');
    if (selfService) byId('clinic-messenger-connect-help').textContent = authorized
      ? 'Your Facebook Page is connected.'
      : byId('clinic-messenger-page-choice').hidden
        ? 'Use the Facebook profile that manages your clinic’s Page.'
        : '';
    show('clinic-messenger-connect-help', !choosingPage);
    const connectOptions = byId('clinic-messenger-connect-options');
    const connectState = (selfService || factsReady) ? (authorized ? 'authorized' : 'ready') : 'waiting';
    const connectOptionsState = selfService ? 'self-service-' + connectState : connectState;
    if (connectOptions.dataset.state !== connectOptionsState ||
        connectOptions.dataset.location !== setup.locationId) {
      connectOptions.open = !selfService && connectState === 'ready';
      connectOptions.dataset.state = connectOptionsState;
      connectOptions.dataset.location = setup.locationId;
    }
    connectOptions.hidden = selfService ? authorized || !byId('clinic-messenger-page-choice').hidden : !factsReady;
    if (selfService) {
      if (connectOptions.contains(byId('clinic-messenger-connect'))) connectOptions.before(byId('clinic-messenger-connect'));
    } else if (!connectOptions.contains(byId('clinic-messenger-connect'))) {
      connectOptions.append(byId('clinic-messenger-connect'));
    }
    show('clinic-messenger-connect', !selfService || !connectOptions.hidden);
    byId('clinic-messenger-connect-summary').textContent = authorized ? 'Connection options' : 'What to click in Facebook';
    const connect = byId('clinic-messenger-connect');
    connect.textContent = selfService ? 'Connect Facebook Page' : authorized ? 'Reconnect in Facebook' : 'Continue to Facebook';
    connect.classList.toggle('clinic-secondary', authorized);
    const chatUrl = canSend ? messengerTestChat(setup) : '';
    const help = byId('clinic-messenger-test-help');
    let instruction = authorized
      ? (selfService ? 'Prepare a private test message to check delivery.' : 'Confirm your clinic facts to start the private reply test.')
      : selfService ? 'Connect Facebook to start the private test.' : 'Confirm your clinic facts and connect Facebook to start the test.';
    if (selfService && complete && setupTest && connected) {
      instruction = 'The new test passed. Patient replies are on.';
    } else if (selfService && complete && !connected) {
      instruction = 'Test passed. Eden’s reply and the test inquiry were recorded. Confirm your clinic facts and turn on patient replies when ready.';
    } else if (selfService && complete) {
      instruction = 'Patient replies are on.';
    } else if (complete) {
      const booking = setup.facts.bookingMode === 'information'
        ? 'direct patients to your clinic team for bookings.'
        : 'collect booking requests. Your team confirms appointment times.';
      instruction = 'Congratulations! Your AI receptionist is connected to Facebook Messenger. It can answer patient inquiries 24/7 and ' + booking;
    } else if (test) instruction = 'Eden sent the test reply. Waiting for the Facebook Page connection to finish verifying.';
    else if (opened) instruction = 'After you paste and send the test message, check for Eden’s reply here.';
    else if (canSend) instruction = 'Open Messenger, paste the copied test message, and press Send. Then return here.';
    else if (ready) instruction = expired ? 'This test message expired. Create a new one to continue.' :
      selfService ? 'Send a private test booking to check Eden’s reply.' :
        'Send a private message to check that Eden replies and brings the inquiry here.';
    if (paused) instruction = 'An owner can resume Messenger automation in Settings before a private test.';
    if (!activeStep && complete && patientRepliesOn) instruction = '';
    if (help.textContent !== instruction) help.textContent = instruction;
    byId('clinic-messenger-test-instructions').hidden = !canSend;
    byId('clinic-messenger-test-recovery').hidden = !opened;
    show('clinic-messenger-test-retry-send', canSend && chatUrl && setup.pageUrl);
    const start = byId('clinic-messenger-start-test');
    show(start.id, !paused && ready && (complete || (!test && !waiting)));
    start.textContent = (selfService && setup.testPassed) || complete ? 'Run another test'
      : selfService ? 'Start test booking' : 'Prepare a test message';
    show('clinic-messenger-test-page', chatUrl && (!selfService || !opened));
    show('clinic-messenger-test-page-fallback', canSend && !chatUrl && setup.pageUrl);
    show('clinic-messenger-check-test', opened || (test && !complete));
    renderMessengerTestResult(complete ? test : null, activeStep === 4 ? byId('clinic-messenger-launch-step') : steps[2], setup.locationId);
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
        focusMessengerNextAction(setup);
        return;
      }
      messengerGuideStatus('Clinic facts saved for Messenger.', 'success');
      const connection = state.connections.find(row => row.channel === 'facebook_messenger');
      byId(['verifying', 'connected'].includes(connection?.status) ? 'clinic-messenger-test-help' : 'clinic-messenger-connect').focus();
    } catch (error) {
      if (isCurrentLocation()) messengerGuideStatus(error.message, 'error');
    } finally { fields.forEach(field => { field.disabled = false; }); }
  });

  byId('clinic-messenger-find-facts').addEventListener('click', () => {
    switchWorkspaceView('profile', true);
    byId('clinic-profile-title').focus();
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
    for (const name of ['address', 'bookingRules', 'language', 'bookingMode', 'currency', 'additionalDetails']) {
      if (setup.facts?.[name]) facts[name] = setup.facts[name];
    }
    facts.hours ||= setup.facts?.hours || '';
    facts.services ||= setup.facts?.services || '';
    fillMessengerFacts(facts);
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.querySelector('textarea').focus();
  });
  byId('clinic-messenger-dismiss-import').addEventListener('click', () => {
    clearOwnerSetup();
    renderMessengerGuide();
  });

  byId('clinic-messenger-edit-facts').addEventListener('click', () => {
    factsForm.hidden = false;
    renderMessengerGuide();
    factsForm.elements.services.focus();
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
    if (setup && (setup.selfService || setup.facts)) startMessenger(event.currentTarget, setup);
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
    const onlyPage = pending.pages.length === 1 ? pending.pages[0] : null;
    if (!onlyPage) select.append(new Option('Choose your clinic’s Page', ''));
    for (const page of pending.pages) select.append(new Option(page.name, page.id));
    label.append(select);
    const submit = document.createElement('button');
    submit.type = 'submit';
    label.hidden = Boolean(onlyPage);
    submit.textContent = onlyPage ? 'Connect ' + onlyPage.name : 'Connect selected Page';
    const back = channelButton('Choose a different Page in Facebook', () => {
      messengerPageChoice = null;
      renderMessengerGuide();
      byId('clinic-messenger-connect').focus();
    }, true);
    const actions = document.createElement('div');
    actions.className = 'clinic-messenger-actions';
    actions.append(submit, back);
    form.replaceChildren(label, actions);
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
          const current = selectedMessengerGuide();
          focusMessengerNextAction(current);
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

  async function retryMessengerTest(prepare, current) {
    try {
      return await prepare();
    } catch (error) {
      if (!current()) return;
      if (!isTemporaryWorkspaceError(error)) throw error;
      // This request only prepares a signed test message. It does not send messages or create bookings.
      await new Promise(resolve => setTimeout(resolve, 800));
      if (current()) return prepare();
    }
  }

  async function startSetupTest(event) {
    const setup = selectedMessengerGuide();
    if (!setup || (setup.selfService && !hasMessengerFacts(setup.facts))) return;
    const button = event.currentTarget;
    const { accountId, locationId } = setup;
    const userId = state.session?.user?.id;
    const current = () => {
      const selected = selectedMessengerGuide();
      return state.session?.user?.id === userId &&
        selected?.accountId === accountId && selected?.locationId === locationId;
    };
    const buttonLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Preparing test…';
    messengerGuideStatus();
    try {
      const test = await retryMessengerTest(() => request('/clinic/messenger/test', {
        method: 'POST', body: JSON.stringify({ accountId, locationId }),
        ...(typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(18000) } : {})
      }), current);
      if (!current() || !test) return;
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
      if (current()) {
        messengerGuideStatus(isTemporaryWorkspaceError(error)
          ? 'Couldn’t reach Eden to prepare the test.' : error.message, 'error');
        button.textContent = 'Retry test booking';
        button.disabled = false;
        button.focus();
      }
    } finally {
      button.disabled = false;
      if (button.textContent === 'Preparing test…') button.textContent = buttonLabel;
    }
  }
  byId('clinic-messenger-start-test').addEventListener('click', startSetupTest);
  byId('clinic-messenger-restart-test').addEventListener('click', startSetupTest);
  async function runMessengerOnboardingCheck() {
    const button = byId('clinic-messenger-run-check');
    const setup = selectedMessengerGuide();
    if (!setup || button.disabled) return;
    const { accountId, locationId } = setup;
    const userId = state.session?.user?.id;
    const approval = setup.facts?.profileApprovedAt;
    const current = () => {
      const selected = selectedMessengerGuide();
      return selected?.locationId === locationId && selected.facts?.profileApprovedAt === approval &&
        state.session?.user?.id === userId;
    };
    const status = byId('clinic-messenger-check-status');
    const results = byId('clinic-messenger-check-results');
    button.disabled = true;
    status.textContent = 'Checking clinic facts and the appointment lifecycle…';
    results.replaceChildren();
    try {
      const report = await request('/clinic/messenger/onboarding-check', {
        method: 'POST', body: JSON.stringify({ accountId: accountId || byId('clinic-account').value, locationId })
      });
      if (!current()) return;
      for (const check of report.checks) {
        const row = document.createElement('li');
        row.textContent = (check.passed ? 'Passed · ' : 'Review · ') + check.label;
        if (!check.passed && check.reply) {
          const reply = document.createElement('p');
          reply.textContent = check.reply;
          row.append(reply);
        }
        results.append(row);
      }
      status.textContent = report.checks.every(check => check.passed)
        ? 'Simulation ready. Use the private Messenger test to verify delivery.'
        : 'Needs attention. Review the results below, then verify delivery with a private Messenger test.';
    } catch (error) {
      if (current()) status.textContent = error.status === 409 ? 'Approve the Clinic Facts before running checks.' :
        error.status === 429 ? 'A check is already running. Try again shortly.' : 'Couldn’t run the checks. Try again.';
    } finally {
      button.disabled = false;
      if (!current()) renderMessengerGuide();
    }
  }
  byId('clinic-messenger-run-check').addEventListener('click', runMessengerOnboardingCheck);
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
    if ((!attempt?.opened && !receivedSetupTest()) || guide.hidden || checkingTest) return;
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
      }
      await refreshActivity(true, { allowOutsideDaily: true });
      renderChannels(channelSteps.filter(step => step.channel === 'facebook_messenger'));
      renderMessengerGuide();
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
  heroAction.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const destination = heroAction.getAttribute('href');
    if (destination === '#clinic-create') {
      openClinicWelcome();
    } else if (destination === '/clinic/?view=daily') {
      openDailyWork();
    } else {
      switchWorkspaceView('setup', true);
      channelSteps.find(step => step.link.dataset.connected !== 'true')?.link.click();
    }
  });

  function createChannelSteps() {
    const list = byId('clinic-channels');
    let activePanel;
    const highlight = panel => {
      activePanel?.classList.remove('clinic-channel-focused');
      activePanel = panel;
      activePanel?.classList.add('clinic-channel-focused');
      document.body.classList.toggle('clinic-channel-focus', Boolean(activePanel));
    };
    document.addEventListener('pointerdown', event => {
      if (activePanel && !activePanel.contains(event.target)) highlight(null);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && activePanel) highlight(null);
    });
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
        highlight(panel);
        heading.focus({ preventScroll: true });
        panel.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      });
      heading.addEventListener('click', event => {
        if (!event.defaultPrevented && !panel.open) highlight(panel);
      });
      panel.addEventListener('toggle', () => {
        if (!panel.open && activePanel === panel) highlight(null);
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
      check:'<path d="m6 12 4 4 8-8"/>',
      chat:'<path d="M4 5h16v11h-8l-5 4v-4H4zM8 10h8"/>',
      exit:'<path d="M10 4H5v16h5m-1-8h12m-4-4 4 4-4 4"/>',
      phone:'<path d="M5 4h4l2 4-3 2a13 13 0 0 0 6 6l2-3 4 2v4c-7 3-18-8-15-15Z"/>',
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
        <button type="button" id="clinic-alert-sound" class="clinic-live-label" aria-pressed="false">Enable alert sound</button>
        <ul id="clinic-support-alerts" aria-label="Eden support" hidden></ul>
        <ul id="clinic-workspace-alerts" aria-label="Recent activity"></ul>
      </section>
    </details>
    <details id="clinic-account-menu">
      <summary>${workspaceIcon('settings')}<span>Account</span></summary>
      <div class="clinic-workspace-popover">
        <div id="clinic-workspace-identity"></div>
        <button type="button" id="clinic-open-settings" class="clinic-popover-action">${workspaceIcon('settings')}Settings</button>
        <button type="button" id="clinic-open-support" class="clinic-popover-action">${workspaceIcon('chat')}Ask Eden</button>
        <a href="/" class="clinic-popover-action">${workspaceIcon('setup')}Eden services</a>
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
    toolbar.querySelector('#clinic-identity').classList.add('clinic-live-label');
    const signOut = toolbar.querySelector('#clinic-signout');
    signOut.classList.add('clinic-popover-action');
    signOut.insertAdjacentHTML('afterbegin', workspaceIcon('exit'));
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
    profile.innerHTML = '<h1 id="clinic-profile-title" tabindex="-1">Clinic profile</h1><p id="clinic-profile-location" class="clinic-workspace-context"></p><section class="clinic-profile-overview" aria-labelledby="clinic-profile-overview-title"><h2 id="clinic-profile-overview-title">Setup overview</h2><div id="clinic-profile-channels"></div><div id="clinic-profile-booking"></div></section><div id="clinic-approved-facts"></div>';
    const settings = document.createElement('section');
    settings.id = 'clinic-settings-view';
    settings.className = 'clinic-workspace-admin';
    settings.innerHTML = '<h1 tabindex="-1">Settings</h1><p class="clinic-workspace-context"></p><section class="clinic-panel"><h2>Account</h2><p id="clinic-settings-identity"></p><p>Workspace sign-in uses a code sent to your email.</p><button type="button" id="clinic-settings-signout" class="clinic-secondary">Sign out</button></section><section class="clinic-panel" id="clinic-settings-alerts"><h2>Staff alerts</h2><p id="clinic-settings-alert-note">Staff alert email is unavailable for this clinic.</p></section>';
    const pausePanel = document.createElement('section');
    pausePanel.className = 'clinic-panel';
    pausePanel.id = 'clinic-messenger-pause-settings';
    pausePanel.hidden = true;
    pausePanel.innerHTML = `<h2>Messenger automation</h2>
      <p id="clinic-messenger-pause-description"></p>
      <div class="clinic-appointment-actions">
        <button type="button" class="clinic-secondary"></button>
      </div>
      <p class="clinic-save-status" role="status"></p>`;
    settings.querySelector('#clinic-settings-alerts').before(pausePanel);
    const reporting = document.createElement('section');
    reporting.id = 'clinic-settings-revenue';
    reporting.className = 'clinic-panel';
    reporting.innerHTML = '<h2>Clinic currency</h2><p>Set the currency for this location in Revenue Rescue.</p><button type="button" class="clinic-secondary">Open Revenue Rescue</button>';
    reporting.querySelector('button').onclick = () => {
      switchWorkspaceView('revenue',true);
      byId('clinic-revenue-view').querySelector('h1').focus();
    };
    reporting.hidden = true;
    settings.append(reporting);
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
    byId('clinic-settings-revenue').hidden = !canManageClinic;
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

  function renderMessengerPauseSetting() {
    const panel = byId('clinic-messenger-pause-settings');
    const account = state.accounts.find(row => row.id === byId('clinic-account').value);
    panel.hidden = !isClinicOwner || typeof account?.messenger_paused !== 'boolean';
    if (panel.hidden) return;
    const button = panel.querySelector('button');
    const note = panel.querySelector('[role="status"]');
    const paused = account.messenger_paused;
    panel.querySelector('#clinic-messenger-pause-description').textContent = paused
      ? 'Messenger automation is paused for every location in this clinic account.'
      : 'Pause automatic Messenger replies, bookings, and reminders for all locations. Staff can still manage appointments.';
    button.disabled = false;
    button.textContent = paused ? 'Resume Messenger automation' : 'Pause Messenger automation';
    note.textContent = '';
    button.onclick = async () => {
      const userId = state.session?.user?.id;
      const current = () => state.session?.user?.id === userId &&
        byId('clinic-account').value === account.id && isClinicOwner;
      button.disabled = true;
      note.textContent = paused ? 'Resuming Messenger automation…' : 'Pausing Messenger automation…';
      try {
        const { data, error } = await timedRead(state.client.from('clinic_accounts')
          .update({ messenger_paused: !paused }).eq('id', account.id)
          .select('messenger_paused').single());
        if (error || data?.messenger_paused !== !paused) throw error || Error('Pause status unavailable');
        account.messenger_paused = data.messenger_paused;
        if (!current()) return;
        renderMessengerPauseSetting();
        renderChannels();
        renderMessengerGuide();
        note.textContent = paused ? 'Messenger automation resumed.' : 'Messenger automation paused.';
      } catch {
        if (!current()) return;
        note.textContent = 'Couldn’t confirm the change. Refresh before trying again.';
      } finally {
        if (current()) button.disabled = false;
      }
    };
  }

  function renderWorkspaceIdentity(accountId, locationId) {
    const account = state.accounts.find(row => row.id === accountId)?.name?.trim();
    const location = state.locations.find(row => row.id === locationId)?.name?.trim();
    const label = [account, location === account ? '' : location].filter(Boolean).join(' · ');
    for (const subtitle of document.querySelectorAll('.clinic-workspace-context')) {
      subtitle.textContent = label;
    }
  }

  function clearRevenueView() {
    ClinicRescue.reports({manager:false});
  }

  function clearOwnerOverview() {
    overviewLocation = undefined;
    workspaceViews.links.overview.href = '/clinic/?view=overview';
    workspaceViews.links.revenue.href = '/clinic/?view=revenue';
    byId('clinic-profile-channels').replaceChildren();
    byId('clinic-profile-booking').replaceChildren();
    const facts = byId('clinic-approved-facts');
    facts.replaceChildren();
    delete facts.dataset.statusLabel;
    delete facts.dataset.setupState;
    clinicFactsRequest = undefined;
    byId('clinic-home-attention').textContent = 'Review Daily Action';
    byId('clinic-home-appointments').textContent = 'Open today’s appointments';
    byId('clinic-overview-connections').replaceChildren();
    byId('clinic-overview-revenue').textContent = 'Loading clinic…';
    byId('clinic-overview-open-report').hidden = true;
  }

  function clinicServiceKey(name) {
    const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
    return ['teeth cleaning', 'dental cleaning', 'standard cleaning'].includes(key) ? 'cleaning' : key;
  }

  const clinicPriceStart = /(?:[₱฿$€£]\s*|(?:PHP|THB|USD)\s*)?\d/.source;
  const clinicPriceQualifier = /(?:starting (?:at|from)|starts? (?:at|from)|from|costs?|priced at)/.source;
  const clinicServicePriceSeparator = new RegExp(
    String.raw`^(.+?)\s*(?:[-—–=|]\s*|\(\s*)(?:${clinicPriceQualifier}\s+)?(?=${clinicPriceStart})`, 'i'
  );
  const clinicServiceQualifiedPrice = new RegExp(
    String.raw`^(.+?)\s+${clinicPriceQualifier}\s+(?=${clinicPriceStart})`, 'i'
  );

  function clinicServiceOptions(services = '', duplicates) {
    const options = new Map();
    for (const line of services.split(/\r?\n/)) {
      const text = line.trim();
      const listed = /^(?:•|[-*])\s+/.test(text);
      const entry = text.replace(/^(?:•|[-*])\s+/, '');
      const named = entry.match(/^(.+?)(?:\s*[:：]\s*|\s+[—–-]\s+)/) ||
        entry.match(clinicServicePriceSeparator);
      const qualifiedPrice = entry.match(clinicServiceQualifiedPrice);
      const barePrice = entry.match(/^(.+?)\s+(?=[₱฿$€£]\s*\d|(?:PHP|THB|USD)\s*\d|\d[\d,.]*(?:\s+(?:pesos?|baht|dollars?|PHP|THB|USD)\b|\s*$))/i);
      const candidate = (named?.[1] || qualifiedPrice?.[1] || barePrice?.[1] || (listed ? entry : '')).trim();
      if (!candidate || candidate.length > 100 || /[<>]/.test(candidate)) continue;
      const key = clinicServiceKey(candidate);
      if (!options.has(key)) options.set(key, candidate);
      else duplicates?.add(options.get(key));
    }
    return options;
  }

  function clinicSourceUrl(value, mapsOnly) {
    if (!value.trim()) return '';
    try {
      const url = new URL(value.trim());
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return null;
      if (mapsOnly && (url.protocol !== 'https:' || url.port ||
          !((['google.com', 'www.google.com'].includes(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname)) ||
          (url.hostname === 'maps.google.com' && url.pathname.startsWith('/')) ||
          (url.hostname === 'goo.gl' && /^\/maps\/[\w-]+$/.test(url.pathname)) ||
          (url.hostname === 'maps.app.goo.gl' && /^\/[\w-]+$/.test(url.pathname))))) return null;
      return url.href.length <= 2048 ? url.href : null;
    } catch {
      return null;
    }
  }

  function clinicFactDraftChanges(findings, fields) {
    const changes = [];
    const skipped = [];
    for (const [field, input] of fields) {
      const values = [...new Set(findings.filter(finding => finding.field === field)
        .map(finding => finding.value.replace(/\s+/g, ' ').trim()).filter(Boolean))];
      if (!values.length) continue;
      const before = input.value;
      let value;
      if (field === 'address' || field === 'hours') {
        if (values.length !== 1) {
          skipped.push({ field, reason: 'Choose one cited option.' });
          continue;
        }
        value = values[0];
      } else {
        const existing = new Set(before.split(/\r?\n/).map(line => line.trim().toLowerCase()));
        const additions = [];
        const serviceNames = field === 'services' ? clinicServiceOptions(before) : null;
        for (const detail of values) {
          const line = serviceNames ? ('• ' + detail.replace(/^[•*–-]\s+|[.!]$/g, '')) : detail;
          if (existing.has(line.toLowerCase())) continue;
          if (serviceNames) {
            const names = [...clinicServiceOptions(line)];
            if (names.length !== 1 || serviceNames.has(names[0][0])) continue;
            serviceNames.set(...names[0]);
          }
          additions.push(line);
          existing.add(line.toLowerCase());
        }
        value = additions.length ? [before.trimEnd(), ...additions].filter(Boolean).join('\n') : before;
      }
      if (value.length > input.maxLength) {
        skipped.push({ field, reason: 'The draft would exceed the character limit.' });
      } else if (value !== before) {
        changes.push({ field, input, before, value });
      }
    }
    return { changes, skipped };
  }

  function prepareWelcomeDraft(locationId, revision) {
    const review = { revision, promise: request('/clinic/facts/review', {
      method: 'POST', body: JSON.stringify({ locationId }), signal: AbortSignal.timeout(90000)
    }).catch(() => null) };
    welcomeReviews.set(locationId, review);
    return review;
  }

  function connectClinicFactSources(host, locationId, current, draftForm) {
    const rpc = (params = {}) => timedRead(state.client.rpc('workspace_clinic_fact_sources', {
      p_location: locationId, ...params
    }));
    const website = draftForm.elements.websiteUrl;
    const maps = draftForm.elements.mapsUrl;
    const note = host.querySelector('[data-source-status]');
    const review = host.querySelector('[data-source-review]');
    const check = host.querySelector('[data-check-sources]');
    const reviewStatus = host.querySelector('[data-review-status]');
    const results = host.querySelector('[data-review-results]');
    const draftFields = new Map(['services', 'hours', 'address', 'bookingRules']
      .map(field => [field, draftForm.elements[field]]));
    let revision;
    let busy = false;
    let savedLinks;
    let pendingReview;
    let backgroundReview;

    function updateCheck() {
      review.hidden = !clinicFactReviewAvailable || !(website.value || maps.value);
      check.disabled = busy || Boolean(pendingReview || backgroundReview) || !savedLinks ||
        !(savedLinks.websiteUrl || savedLinks.mapsUrl) ||
        website.value !== savedLinks.websiteUrl || maps.value !== savedLinks.mapsUrl;
    }

    function clearReview() {
      pendingReview?.abort();
      pendingReview = undefined;
      backgroundReview = undefined;
      results.replaceChildren();
      reviewStatus.textContent = '';
      updateCheck();
    }

    function renderReview(data, prefill = false) {
      const fieldNames = { services: 'Services', hours: 'Opening hours', address: 'Address',
        bookingRules: 'Booking policies', providers: 'Providers' };
      const statuses = { agrees: 'Matches saved facts', differs: 'Possible discrepancy',
        public_only: 'Published detail to review', needs_review: 'Needs review' };
      const sourceNames = { website: 'Clinic website', maps: 'Google Maps' };
      const sourceStatuses = { found: 'Published evidence found', unverified: 'No evidence verified',
        unavailable: 'Source check unavailable' };
      const order = ['differs', 'needs_review', 'public_only', 'agrees'];
      const findings = [...data.findings].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
      const section = document.createElement('section');
      const choices = [];
      const draftStatus = document.createElement('p');
      draftStatus.className = 'clinic-save-status';
      draftStatus.setAttribute('role', 'status');
      function addText(parent, tag, value) {
        const element = document.createElement(tag);
        element.textContent = value;
        parent.append(element);
        return element;
      }
      addText(section, 'h4', 'Source review');
      const sources = document.createElement('ul');
      for (const item of data.sources) {
        addText(sources, 'li', sourceNames[item.kind] + ' · ' + sourceStatuses[item.status]);
      }
      section.append(sources);
      for (const finding of findings) {
        const details = document.createElement('details');
        details.open = finding.status !== 'agrees';
        addText(details, 'summary', fieldNames[finding.field] + ' · ' + statuses[finding.status]);
        addText(details, 'p', finding.note);
        addText(details, 'p', 'Published · ' + finding.value);
        if (finding.savedValue) addText(details, 'p', 'Saved · ' + finding.savedValue);
        const url = clinicSourceUrl(finding.url, false);
        if (url) {
          const link = addText(details, 'a', sourceNames[finding.source] + ' · ' + finding.title);
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          const target = draftFields.get(finding.field);
          if (target && finding.status !== 'agrees') {
            const label = document.createElement('label');
            const option = document.createElement('input');
            option.type = 'checkbox';
            option.setAttribute('aria-label', 'Use in ' + fieldNames[finding.field] + ' draft · ' + finding.value);
            const replace = ['address', 'hours'].includes(finding.field);
            const unique = !replace || findings.filter(item => item.field === finding.field)
              .every(item => item.value.trim() === finding.value.trim());
            option.checked = finding.status === 'public_only' && !target.value.trim() && unique;
            label.append(option, document.createTextNode(replace && target.value.trim()
              ? ' Replace the ' + fieldNames[finding.field].toLowerCase() + ' in the draft'
              : ' Use this detail in the draft'));
            details.append(label);
            choices.push({ option, finding });
          }
        }
        section.append(details);
      }
      if (data.missingFields.length) {
        addText(section, 'p', 'No public evidence verified for ' +
          data.missingFields.map(field => fieldNames[field]).join(', ') + '.');
      }
      if (choices.length) {
        const actions = document.createElement('div');
        actions.className = 'clinic-appointment-actions';
        const apply = addText(actions, 'button', 'Use selected details in draft');
        const editDraft = addText(actions, 'button', 'Edit draft');
        const undo = addText(actions, 'button', 'Undo draft fill');
        for (const button of [apply, editDraft, undo]) {
          button.type = 'button';
          button.className = 'clinic-secondary';
        }
        editDraft.hidden = undo.hidden = true;
        let applied = [];
        const selected = () => choices.filter(({ option }) => option.checked).map(({ finding }) => finding);
        const updateApply = () => { apply.disabled = !selected().length; };
        for (const { option } of choices) option.addEventListener('change', updateApply);
        updateApply();
        const updateDraft = () => {
          draftForm.elements.approved.checked = false;
          draftForm.dispatchEvent(new Event('input', { bubbles: true }));
        };
        apply.onclick = () => {
          if (!current() || draftForm.elements.approved.disabled) return;
          applyDraft();
        };
        function applyDraft(onlyEmpty = false) {
          const targets = onlyEmpty ? new Map([...draftFields].filter(([, input]) => !input.value.trim())) : draftFields;
          const { changes, skipped } = clinicFactDraftChanges(selected(), targets);
          for (const change of changes) change.input.value = change.value;
          if (changes.length) {
            applied = changes;
            editDraft.hidden = undo.hidden = false;
            updateDraft();
          }
          draftStatus.textContent = [
            changes.length ? 'Draft updated. Review the edited fields before approving and saving.'
              : 'No new details were added to the draft.',
            ...skipped.map(({ field, reason }) => fieldNames[field] + ' · ' + reason)
          ].join(' ');
        }
        editDraft.onclick = () => {
          if (current()) applied[0]?.input.focus();
        };
        undo.onclick = () => {
          if (!current() || draftForm.elements.approved.disabled) return;
          const untouched = applied.filter(change => change.input.value === change.value);
          for (const change of untouched) change.input.value = change.before;
          if (untouched.length) updateDraft();
          draftStatus.textContent = untouched.length === applied.length ? 'Last draft fill undone.' :
            'Later edits were kept.';
          applied = [];
          editDraft.hidden = undo.hidden = true;
        };
        sources.after(actions, draftStatus);
        if (prefill && !draftForm.elements.approved.disabled && selected().length) applyDraft(true);
      }
      results.replaceChildren(section);
      reviewStatus.textContent = findings.length ? 'Review ready. Your saved facts are unchanged.' :
        'No published details could be verified. Check the saved links and try again.';
    }

    check.onclick = async () => {
      if (!current() || check.disabled) return;
      const controller = new AbortController();
      pendingReview = controller;
      const timeout = setTimeout(() => controller.abort(), 90000);
      updateCheck();
      results.replaceChildren();
      reviewStatus.textContent = 'Checking published clinic details…';
      try {
        const data = await request('/clinic/facts/review', {
          method: 'POST', body: JSON.stringify({ locationId }), signal: controller.signal
        });
        if (!current() || pendingReview !== controller) return;
        if (data.sourceRevision !== revision) {
          reviewStatus.textContent = 'Source links changed. Reload Clinic profile to review the latest links.';
          return;
        }
        renderReview(data);
      } catch (error) {
        if (!current() || pendingReview !== controller) return;
        reviewStatus.textContent = error.status === 429 ? 'A check just ran. Wait a moment and try again.' :
          'Couldn’t complete the source review. Try again.';
      } finally {
        clearTimeout(timeout);
        if (pendingReview === controller) pendingReview = undefined;
        updateCheck();
      }
    };
    function showSaved(data) {
      revision = data.revision;
      savedLinks = data;
      website.value = data.websiteUrl;
      maps.value = data.mapsUrl;
    }

    function setBusy(value) {
      busy = value;
      website.disabled = maps.disabled = value || !savedLinks;
      updateCheck();
    }
    host.addEventListener('input', event => {
      if (event.target !== website && event.target !== maps) return;
      website.setCustomValidity('');
      maps.setCustomValidity('');
      clearReview();
    });

    function readEdits() {
      if (!savedLinks) return {};
      const websiteUrl = clinicSourceUrl(website.value, false);
      const mapsUrl = clinicSourceUrl(maps.value, true);
      website.setCustomValidity(websiteUrl === null ? 'Enter a public website URL beginning with https:// or http://.' : '');
      maps.setCustomValidity(mapsUrl === null ? 'Paste the HTTPS link from Google Maps.' : '');
      if (!website.reportValidity() || !maps.reportValidity()) return null;
      return {
        values: { websiteUrl, mapsUrl },
        changed: websiteUrl !== savedLinks.websiteUrl || mapsUrl !== savedLinks.mapsUrl
      };
    }

    async function saveLinks({ websiteUrl, mapsUrl }) {
      clearReview();
      setBusy(true);
      try {
        let { data, error } = await rpc({ p_website_url: websiteUrl, p_maps_url: mapsUrl, p_revision: revision });
        if (error?.code === '40001') {
          const saved = await rpc();
          if (!saved.error && saved.data?.websiteUrl === websiteUrl && saved.data?.mapsUrl === mapsUrl) {
            data = saved.data;
            error = null;
          }
        }
        if (error) throw error;
        if (current()) showSaved(data);
      } finally {
        setBusy(false);
      }
    }

    async function loadSources() {
      setBusy(true);
      note.textContent = 'Loading source links…';
      try {
        const { data, error } = await rpc();
        if (!current()) return;
        if (error) throw error;
        showSaved(data);
        note.textContent = '';
        setBusy(false);
        const emptyDraft = [...draftFields.values()].every(input => !input.value.trim());
        const background = welcomeReviews.get(locationId) || (clinicFactReviewAvailable && emptyDraft &&
          (data.websiteUrl || data.mapsUrl) ? prepareWelcomeDraft(locationId, revision) : null);
        if (background?.revision === revision) {
          backgroundReview = background;
          updateCheck();
          reviewStatus.textContent = 'Preparing your clinic facts draft…';
          const result = await background.promise;
          if (current() && backgroundReview === background) {
            backgroundReview = undefined;
            updateCheck();
            if (result?.sourceRevision === revision) renderReview(result, true);
            else reviewStatus.textContent = 'The draft could not be prepared. Check the sources again or enter your facts.';
          }
        }
      } catch {
        if (current()) note.textContent = 'Couldn’t load source links. Reload Clinic profile to try again.';
        setBusy(false);
      }
    }
    void loadSources();
    return { readEdits, saveLinks, clearReview };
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
    const factsStatus = (label, state) => {
      host.dataset.statusLabel = label;
      host.dataset.setupState = state;
      const status = byId('clinic-profile-facts-status');
      if (status) {
        status.textContent = label;
        status.dataset.setupState = state;
      }
    };
    empty(host,'Loading approved facts…');
    byId('clinic-profile-booking').replaceChildren();
    factsStatus('Checking…', 'pending');
    try {
      const {data,error} = await timedRead(state.client.rpc('workspace_clinic_facts',{p_location:locationId}));
      if (!current()) return;
      if (error) throw error;
      const form = document.createElement('form');
      form.className = 'clinic-form clinic-approved-facts-form';
      form.noValidate = true;
      form.innerHTML = `<div class="clinic-setup-title"><h2>Clinic facts</h2><small>Messenger</small></div>
        <label>Services<textarea name="services" required maxlength="900" aria-describedby="clinic-facts-services-count" placeholder="Dental cleaning: ₱1,500&#10;Dental consultation: ₱800"></textarea>
          <span class="clinic-facts-count" id="clinic-facts-services-count"></span></label>
        <p class="clinic-facts-hint">Use one service per line. Use Add a service for a name without a price. Keep patient details out.</p>
        <details class="clinic-add-service">
          <summary>Add a service</summary>
          <div class="clinic-service-fields">
            <label>Service name<input data-service-name maxlength="100" placeholder="e.g. Dental consultation"></label>
            <label>Price or details (optional)<input data-service-details maxlength="240" placeholder="e.g. From ₱800"></label>
            <button class="clinic-secondary" type="button" data-add-service>Add to list</button>
          </div>
          <p role="status" data-add-status></p>
        </details>
        <label>Opening hours<textarea name="hours" required maxlength="900" aria-describedby="clinic-facts-hours-count" placeholder="Mon–Fri, 9:00 a.m.–6:00 p.m. Sat, 9:00 a.m.–1:00 p.m. Closed Sundays."></textarea>
          <span class="clinic-facts-count" id="clinic-facts-hours-count"></span></label>
        <div class="clinic-facts-links" data-fact-links>
          <div class="clinic-setup-title">
            <label for="clinic-facts-website">Clinic website (optional)</label>
            ${clinicSetupInfo('clinic-facts-link-help', 'About clinic source links')}
          </div>
          <div id="clinic-facts-link-help" class="clinic-info-popover" popover>
            <p>Eden can use your website and Google Maps links to fill in Clinic Facts for you to review.</p>
          </div>
          <input id="clinic-facts-website" name="websiteUrl" type="url" maxlength="2048" placeholder="https://your-clinic.com" disabled>
          <label>Google Maps listing (optional)
            <input name="mapsUrl" type="url" maxlength="2048" placeholder="https://maps.app.goo.gl/…" disabled>
          </label>
          <p class="clinic-facts-hint" role="status" data-source-status></p>
          <div data-source-review hidden>
            <button class="clinic-secondary" type="button" data-check-sources disabled>Check public sources</button>
            <p class="clinic-save-status" data-review-status role="status"></p>
            <div data-review-results></div>
          </div>
        </div>
        <label>Address<textarea name="address" required maxlength="900" aria-describedby="clinic-facts-address-count" placeholder="2nd Floor, Example Medical Building, 123 Main Street, Cebu City. Elevator beside the lobby."></textarea>
          <span class="clinic-facts-count" id="clinic-facts-address-count"></span></label>
        <label>Booking instructions<textarea name="bookingRules" required maxlength="900" aria-describedby="clinic-facts-bookingRules-count" placeholder="New patients should arrive 15 minutes early. Please message us at least 24 hours ahead to cancel or reschedule."></textarea>
          <span class="clinic-facts-count" id="clinic-facts-bookingRules-count"></span></label>
        <label class="clinic-facts-confirm"><input name="approved" type="checkbox" required> I approve these facts for patient-facing use.</label>
        <div class="clinic-facts-save">
          <button type="submit">Save clinic facts</button>
          <p class="clinic-save-status" role="status" data-facts-status></p>
        </div>`;
      const services = form.elements.services;
      const serviceName = form.querySelector('[data-service-name]');
      const serviceDetails = form.querySelector('[data-service-details]');
      const addService = form.querySelector('[data-add-service]');
      const addStatus = form.querySelector('[data-add-status]');
      const note = form.querySelector('[data-facts-status]');
      const fields = [...form.querySelectorAll('textarea')];
      const updateFactCounts = () => {
        for (const field of fields) {
          const count = form.querySelector('#' + field.getAttribute('aria-describedby'));
          const length = field.value.length;
          count.textContent = length + ' / ' + field.maxLength + ' characters';
          count.toggleAttribute('data-near-limit', length >= field.maxLength * .9);
          if (length === field.maxLength) count.textContent += ' · Limit reached';
        }
      };
      let savedNoticeTimer;
      let editVersion = 0;
      const markFactsEdited = () => {
        updateFactCounts();
        editVersion++;
        if (note.dataset.kind !== 'success') return;
        clearTimeout(savedNoticeTimer);
        delete note.dataset.kind;
        note.textContent = '';
      };
      form.addEventListener('input', markFactsEdited);
      addService.onclick = () => {
        const name = serviceName.value.trim();
        const details = serviceDetails.value.trim();
        if (!name || /[<>]/.test(name + details) || name.includes(' — ')) {
          addStatus.textContent = 'Enter a service name. Put pricing and notes in the details field.';
          serviceName.focus();
          return;
        }
        if (clinicServiceOptions(services.value).has(clinicServiceKey(name))) {
          addStatus.textContent = 'This service is already listed. Edit its existing line to change the details.';
          services.focus();
          return;
        }
        const line = '• ' + name + (details ? ' — ' + details : '');
        const updated = [services.value.trimEnd(), line].filter(Boolean).join('\n');
        if (updated.length > services.maxLength) {
          addStatus.textContent = 'Shorten the existing service list before adding this service.';
          return;
        }
        services.value = updated;
        markFactsEdited();
        form.elements.approved.checked = false;
        serviceName.value = serviceDetails.value = '';
        addStatus.textContent = 'Added to the list. Save clinic facts to make it available for automatic booking.';
        serviceName.focus();
      };
      for (const field of [serviceName,serviceDetails]) field.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        addService.click();
      });
      let approved = data;
      for (const area of fields) area.value = data?.[area.name] || '';
      updateFactCounts();
      form.onsubmit = async event => {
        event.preventDefault();
        if (!current()) return;
        const button = form.querySelector('[type="submit"]');
        if (button.disabled) return;
        const sourceEdits = sources.readEdits();
        if (!sourceEdits) return;
        const approval = form.elements.approved;
        const facts = Object.fromEntries(fields.map(area=>[area.name,area.value.trim()]));
        const factsChanged = Object.entries(facts).some(([field,value])=>value !== (approved?.[field] || ''));
        const saveFacts = approval.checked && (factsChanged || !approved?.profileApprovedAt);
        if (saveFacts && (serviceName.value.trim() || serviceDetails.value.trim())) {
          serviceName.closest('details').open = true;
          addStatus.textContent = 'Add this service to the list or clear the fields before saving.';
          serviceName.focus();
          return;
        }
        clearTimeout(savedNoticeTimer);
        delete note.dataset.kind;
        const savedVersion = editVersion;
        if ((saveFacts || !sourceEdits.changed) && Object.values(facts).some(value=>!value)) {
          note.textContent = 'Enter all four clinic facts.';
          fields.find(area => !area.value.trim())?.focus();
          return;
        }
        if (!saveFacts && !sourceEdits.changed) {
          if (factsChanged || !approved?.profileApprovedAt) approval.reportValidity();
          else note.textContent = 'No changes to save.';
          return;
        }
        button.disabled = true;
        approval.disabled = true;
        let linksSaved = false;
        note.textContent = 'Saving…';
        try {
          if (sourceEdits.changed) {
            try {
              await sources.saveLinks(sourceEdits.values);
              if (!current()) return;
              linksSaved = true;
            } catch (error) {
              if (current()) note.textContent = error?.code === '40001'
                ? 'Someone changed these links. Copy any edits you want to keep, then reload.'
                : 'Couldn’t confirm the source links were saved. Try again.';
              return;
            }
          }
          if (!saveFacts) {
            note.textContent = factsChanged
              ? 'Source links saved. Approve and save when your fact edits are ready.'
              : 'Source links saved.';
            return;
          }
          let {data,error} = await timedRead(state.client.rpc('workspace_clinic_facts',{
            p_location:locationId,p_facts:facts,p_expected:approved
          }));
          if (!current()) return;
          if (error?.code==='40001') {
            const saved = await timedRead(state.client.rpc('workspace_clinic_facts',{p_location:locationId}));
            if (!current()) return;
            if (!saved.error && Object.entries(facts).every(([field,value])=>saved.data?.[field]===value)) {
              data = saved.data;
              error = null;
            }
          }
          if (error) {
            if (error.code==='40001') {
              note.textContent = (linksSaved ? 'Source links saved. ' : '') +
                'Someone changed these facts. Copy any edits you want to keep, then reload.';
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
          factsStatus('Approved', 'ready');
          const duplicates = new Set();
          const savedServices = clinicServiceOptions(approved.services, duplicates);
          const missingServices = [];
          bookingSettings.dispatchEvent(new CustomEvent('clinic-facts-saved', {
            detail: {savedServices, missingServices}
          }));
          sources.clearReview();
          const messenger = selectedMessengerGuide();
          if (messenger) {
            messenger.facts = data;
            renderChannels();
            renderMessengerGuide({resetFacts:true});
          }
          approval.checked = false;
          const warnings = [];
          if (duplicates.size) warnings.push(`Review repeated service names: ${[...duplicates].join(', ')}.`);
          if (missingServices.length) warnings.push(
            `Restore these services in Clinic facts or turn off their automatic booking: ${missingServices.join(', ')}.`
          );
          if (warnings.length) {
            note.textContent = warnings.join(' ');
          } else if (savedVersion !== editVersion) {
            note.textContent = 'You have newer edits to save.';
          } else {
            note.dataset.kind = 'success';
            note.textContent = 'Saved';
            savedNoticeTimer = setTimeout(() => {
              delete note.dataset.kind;
              note.textContent = '';
            }, 5000);
          }
        } catch (error) {
          if (current()) note.textContent = (linksSaved ? 'Source links saved. ' : '') +
            (isTemporaryWorkspaceError(error)
              ? 'Couldn’t confirm the facts were saved. Your edits are still here. Try again.'
              : 'Could not save clinic facts. Try again.');
        }
        finally { button.disabled = false; approval.disabled = false; }
      };
      const bookingSettings = document.createElement('section');
      host.replaceChildren(form, bookingSettings);
      const sources = connectClinicFactSources(form.querySelector('[data-fact-links]'), locationId, current, form);
      if (data?.profileApprovedAt) factsStatus('Approved', 'ready');
      else factsStatus('Needs review', 'pending');
      void loadMessengerAutoBookingSettings(bookingSettings, locationId, current, () => approved);
    } catch {
      if (!current()) return;
      clinicFactsRequest = undefined;
      empty(host,'Approved clinic facts are unavailable right now.');
      factsStatus('Couldn’t check', 'pending');
    }
  }


  function clinicSetupInfo(id, label) {
    return `<button type="button" class="clinic-info-button" popovertarget="${id}" aria-label="${label}">i</button>`;
  }

  async function loadMessengerAutoBookingSettings(host, locationId, current, savedFacts) {
    const rpc = settings => timedRead(state.client.rpc(
      settings.p_windows ? 'save_messenger_auto_booking_windows' : 'workspace_messenger_auto_booking',
      { p_location: locationId, ...settings }
    ));
    let initial;
    try {
      const { data, error } = await rpc({});
      if (error || !data?.enrolled || !current()) return;
      initial = data;
    } catch {
      return;
    }

    const week = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    host.className = 'clinic-booking-settings clinic-auto-booking';
    host.setAttribute('aria-labelledby', 'clinic-auto-booking-title');
    host.innerHTML = `<div class="clinic-setup-title">
        <h2 id="clinic-auto-booking-title">Automatic booking</h2>
        ${clinicSetupInfo('clinic-booking-explanation', 'How automatic booking works')}
      </div>
      <p>Choose which services Eden can book automatically. Your team doesn’t need to confirm these appointments.</p>
      <p class="clinic-booking-scope">Available on Messenger for clinics in the beta.</p>
      <div id="clinic-booking-explanation" class="clinic-info-popover" popover>
        <p><strong>With Eden Calendar.</strong> Eden checks the agreed time and confirms it if it’s free. If it’s taken, Eden checks an agreed backup. If neither is free, the clinic reviews the request.</p>
        <p><strong>Without a supported booking calendar.</strong> Eden collects a preferred time and can collect a backup. The clinic checks availability and confirms the appointment.</p>
      </div>
      <button type="button" class="clinic-secondary" data-choose-eden hidden>Use Eden Calendar</button>
      <ul class="clinic-auto-booking-rules" aria-label="Services with automatic booking"></ul>
      <p class="clinic-save-status" role="status" data-booking-list-status></p>
      <form class="clinic-form">
        <label>Service <select name="service" aria-describedby="clinic-booking-service-help" required></select></label>
        <p id="clinic-booking-service-help">Choose a saved service from Clinic facts.</p>
        <div data-booking-windows></div>
        <button type="button" class="clinic-secondary" data-add-window hidden>Add hours for other days</button>
        <div class="clinic-booking-fields clinic-booking-appointment-fields">
          <label>Appointment length (min) <input name="duration" type="number" min="5" max="180" required></label>
          <div class="clinic-notice-field">
            <div class="clinic-setup-title">
              <label for="clinic-booking-notice">Advance notice (min)</label>
              ${clinicSetupInfo('clinic-booking-notice-help', 'What advance notice means')}
            </div>
            <div id="clinic-booking-notice-help" class="clinic-info-popover" popover><p>Minimum time between booking and the appointment. With 60 minutes’ notice, a patient booking at 2 pm can choose times after 3 pm.</p></div>
            <input id="clinic-booking-notice" name="notice" type="number" min="0" max="1440" required>
          </div>
        </div>
        <div class="clinic-auto-booking-actions">
          <button type="submit">Enable automatic booking</button>
          <button type="button" class="clinic-secondary" data-clear hidden>Cancel editing</button>
        </div>
      </form>
      <p class="clinic-save-status" role="status"></p>`;

    const form = host.querySelector('form');
    const fields = Object.fromEntries(['service', 'duration', 'notice'].map(name => [
      name, form.elements.namedItem(name)
    ]));
    const windowList = form.querySelector('[data-booking-windows]');
    const addWindow = form.querySelector('[data-add-window]');
    const openTimePicker = createBookingTimePicker(host);
    const save = form.querySelector('[type="submit"]');
    const note = host.querySelector('form + [role="status"]');
    const listNote = host.querySelector('[data-booking-list-status]');
    const list = host.querySelector('ul');
    const chooseEden = host.querySelector('[data-choose-eden]');
    const overviewAction = channelButton('Manage automatic booking', () =>
      focusProfileControl(chooseEden.hidden ? host.querySelector('h2') : chooseEden), true);
    host.querySelector('h2').tabIndex = -1;
    const overviewStatus = document.createElement('span');
    const overviewRow = profileSetupRow('Automatic booking', overviewStatus, overviewAction);
    byId('clinic-profile-booking').replaceChildren(overviewRow);
    const cancelEditing = form.querySelector('[data-clear]');
    let writing = false;
    let readinessTimer;
    let settings = initial;
    let editing = null;
    const serviceHelp = form.querySelector('#clinic-booking-service-help');
    const optionsFromFacts = () => {
      const facts = savedFacts();
      return clinicServiceOptions(facts?.profileApprovedAt ? facts.services : '');
    };
    const serviceLabel = name => name.charAt(0).toUpperCase() + name.slice(1);
    const renderServiceChoices = () => {
      const services = optionsFromFacts();
      const previous = editing?.service || fields.service.value;
      fields.service.replaceChildren(new Option('Choose a service',''));
      for (const [key, name] of services) fields.service.add(new Option(serviceLabel(name),key));
      if (editing && !services.has(editing.service)) fields.service.add(new Option(serviceLabel(editing.service),editing.service));
      fields.service.value = services.has(previous) || editing ? previous : '';
      serviceHelp.textContent = editing && !services.has(editing.service)
        ? 'This existing booking rule has no matching approved service. You can still edit or turn it off.'
        : services.size ? 'Choose a saved service from Clinic facts.'
        : 'Add a service in Clinic facts and save your changes to make it available here.';
    };

    const ruleWindows = rule => rule?.booking_windows || (rule
      ? [{days:rule.weekday_hours, opens:rule.opens_at, closes:rule.closes_at}] : [{}]);
    let windowSequence = 0;

    function appendWindow({days = [], opens = '', closes = ''} = {}) {
      const window = document.createElement('fieldset');
      window.className = 'clinic-booking-window';
      window.innerHTML = `<legend>Days patients can book</legend>
        <div class="clinic-booking-days">
          ${[1, 2, 3, 4, 5, 6, 0].map(day => `<label><input type="checkbox" name="weekdays" value="${day}">${week[day]}</label>`).join('')}
        </div>
        <p class="clinic-booking-days-count clinic-facts-hint" data-day-count></p>
        <div class="clinic-booking-fields clinic-booking-time-range">
          <div><span>From</span><button type="button" class="clinic-secondary" data-time="opens" aria-haspopup="dialog"></button><input name="opens" type="hidden"></div>
          <div><span>Until</span><button type="button" class="clinic-secondary" data-time="closes" aria-haspopup="dialog"></button><input name="closes" type="hidden"></div>
        </div>
        <p class="clinic-facts-hint clinic-booking-time-error" data-time-error aria-live="polite" hidden></p>`;
      for (const box of window.querySelectorAll('[name="weekdays"]')) box.checked = days.includes(Number(box.value));
      const updateDayCount = () => {
        const count = window.querySelectorAll('[name="weekdays"]:checked').length;
        window.querySelector('[data-day-count]').textContent = count === 1 ? '1 day selected' : count + ' days selected';
      };
      window.querySelector('.clinic-booking-days').addEventListener('change', updateDayCount);
      updateDayCount();
      const from = window.querySelector('[name="opens"]');
      const until = window.querySelector('[name="closes"]');
      const timeError = window.querySelector('[data-time-error]');
      timeError.id = 'clinic-booking-time-error-' + ++windowSequence;
      const fromButton = window.querySelector('[data-time="opens"]');
      const untilButton = window.querySelector('[data-time="closes"]');
      fromButton.setAttribute('aria-describedby', timeError.id);
      untilButton.setAttribute('aria-describedby', timeError.id);
      from.value = opens.slice(0,5);
      until.value = closes.slice(0,5);
      for (const [label, button, input] of [['From', fromButton, from], ['Until', untilButton, until]]) {
        const showValue = () => {
          button.textContent = input.value || 'Select time';
          button.setAttribute('aria-label', label + ', ' + button.textContent);
        };
        button.onclick = () => openTimePicker(label, input);
        input.addEventListener('input', showValue);
        showValue();
      }
      const validateRange = () => {
        const message = from.value && until.value && until.value <= from.value
          ? 'Until must be later than From on the same day.' : '';
        timeError.textContent = message;
        timeError.hidden = !message;
        if (message) untilButton.setAttribute('aria-invalid', 'true');
        else untilButton.removeAttribute('aria-invalid');
      };
      window.querySelector('.clinic-booking-time-range').addEventListener('input', validateRange);
      validateRange();
      if (windowList.children.length) {
        const remove = channelButton('Remove these hours', () => {
          window.remove();
          addWindow.disabled = false;
          addWindow.focus();
        }, true);
        window.append(remove);
      }
      windowList.append(window);
      return window;
    }

    addWindow.onclick = () => {
      appendWindow().querySelector('input').focus();
      addWindow.disabled = windowList.children.length >= 7;
    };

    const select = (rule = null) => {
      editing = rule;
      fields.service.value = '';
      renderServiceChoices();
      windowList.replaceChildren();
      ruleWindows(rule).forEach(window => appendWindow(window));
      fields.duration.value = rule?.duration_minutes ?? 30;
      fields.notice.value = rule?.minimum_notice_minutes ?? 30;
      save.textContent = rule ? 'Save booking settings' : 'Enable automatic booking';
      cancelEditing.hidden = !rule;
    };

    const render = () => {
      const active = settings.edenCalendar ? settings.rules.length : 0;
      overviewStatus.textContent = active ? `${active} service${active === 1 ? '' : 's'} enabled`
        : settings.edenCalendar ? 'Off' : 'Calendar setup needed';
      overviewStatus.dataset.setupState = active ? 'ready' : settings.edenCalendar ? 'off' : 'pending';
      form.hidden = !settings.edenCalendar;
      chooseEden.hidden = settings.edenCalendar || !settings.canSelectEden;
      chooseEden.disabled = writing;
      list.replaceChildren(...settings.rules.map(rule => {
        const item = document.createElement('li');
        const label = document.createElement('div');
        const service = document.createElement('strong');
        const name = serviceLabel(rule.service);
        service.textContent = name;
        label.append(service);
        for (const {days, opens, closes} of ruleWindows(rule)) {
          const schedule = document.createElement('small');
          schedule.textContent = `${days.map(day => week[day]).join(', ')} · ${opens.slice(0,5)}–${closes.slice(0,5)} · ${rule.duration_minutes} min`;
          label.append(schedule);
        }
        const editRule = document.createElement('button');
        editRule.type = 'button';
        editRule.className = 'clinic-secondary';
        editRule.textContent = 'Edit ' + name;
        editRule.disabled = writing || !settings.edenCalendar;
        editRule.onclick = () => { select(rule); render(); windowList.querySelector('[data-time="opens"]').focus(); };
        const disable = document.createElement('button');
        disable.type = 'button';
        disable.className = 'clinic-secondary';
        disable.textContent = 'Turn off for ' + name;
        disable.disabled = writing;
        disable.onclick = () => void update({ p_service: rule.service, p_enabled: false });
        const actions = document.createElement('div');
        actions.className = 'clinic-auto-booking-actions';
        actions.append(editRule, disable);
        item.append(label, actions);
        return item;
      }));
      for (const input of form.querySelectorAll('input, button')) input.disabled = writing;
      addWindow.hidden = !settings.multipleWindows;
      addWindow.disabled = writing || windowList.children.length >= 7;
      fields.service.disabled = writing || Boolean(editing);
      save.disabled = writing || (!editing && !optionsFromFacts().size);
    };

    host.addEventListener('clinic-facts-saved', ({detail}) => {
      for (const rule of settings.rules || []) {
        if (!detail.savedServices.has(clinicServiceKey(rule.service))) {
          detail.missingServices.push(serviceLabel(rule.service));
        }
      }
      renderServiceChoices();
      render();
    });

    const checkBookingSetup = async service => {
      let status;
      try {
        const enabled = new Set(settings.rules.map(rule => clinicServiceKey(rule.service)));
        const staffService = [...optionsFromFacts().keys()].find(key => !enabled.has(key));
        const {data, error} = await timedRead(state.client.rpc('check_workspace_messenger_auto_booking', {
          p_location: locationId, p_service: service, p_staff_service: staffService || null
        }));
        if (!error) status = data?.status;
      } catch {
        // The rule has already been saved. A failed check must not appear as a failed save.
      }
      if (!current()) return;
      const name = serviceLabel(optionsFromFacts().get(service) || service);
      switch (status) {
        case 'ready':
          note.dataset.kind = 'success';
          note.textContent = `${name} is ready for automatic booking.`;
          note.setAttribute('data-expiring', '');
          readinessTimer = setTimeout(() => {
            note.removeAttribute('data-expiring');
            if (note.dataset.kind !== 'success') return;
            delete note.dataset.kind;
            note.textContent = '';
          }, 5000);
          break;
        case 'no_eligible_hours':
          note.textContent = `Settings saved for ${name}. Check that the booking hours fit the appointment length and advance notice.`;
          break;
        case 'calendar_required':
          note.textContent = `Settings saved for ${name}. Select Eden Calendar to finish the setup check.`;
          break;
        case 'timezone_required':
          note.textContent = `Settings saved for ${name}. Set a valid time zone for this location before booking automatically.`;
          break;
        case 'rule_missing':
        case 'not_enrolled':
        case 'staff_rule_changed':
          note.textContent = `Settings changed while checking ${name}. Reopen Clinic profile to see the latest settings.`;
          break;
        default:
          note.textContent = `Settings saved for ${name}. Eden couldn’t verify the setup. Save the service again to retry.`;
      }
    };

    const update = async changes => {
      if (writing || !current()) return;
      writing = true;
      render();
      const turningOff = changes.p_enabled === false;
      const result = turningOff ? listNote : note;
      const name = turningOff ? serviceLabel(optionsFromFacts().get(changes.p_service) || changes.p_service) : '';
      clearTimeout(readinessTimer);
      note.removeAttribute('data-expiring');
      for (const message of [note,listNote]) {
        delete message.dataset.kind;
        message.textContent = '';
      }
      result.textContent = turningOff ? `Turning off automatic booking for ${name}…` : 'Saving booking settings…';
      try {
        const { data, error } = await rpc(changes);
        if (!current()) return;
        if (error || !data?.enrolled) throw error || Error('Booking beta is unavailable');
        settings = data;
        if (!turningOff || editing?.service === changes.p_service) select();
        if (turningOff || changes.p_select_eden) {
          result.dataset.kind = 'success';
          result.textContent = turningOff ? `Automatic booking turned off for ${name}.`
            : 'Eden Calendar is selected. Choose the services you want Eden to book.';
        } else {
          result.textContent = 'Settings saved. Checking automatic booking…';
          await checkBookingSetup(changes.p_service);
        }
      } catch {
        if (current()) result.textContent = turningOff
          ? `Couldn’t confirm that automatic booking was turned off for ${name}. Try again.`
          : 'Couldn’t confirm the change. Reopen Clinic Profile to check the saved settings, or try again.';
      } finally {
        writing = false;
        if (current()) render();
      }
    };
    chooseEden.onclick = () => void update({ p_select_eden: true });
    cancelEditing.onclick = () => { select(); render(); fields.service.focus(); };
    form.onsubmit = event => {
      event.preventDefault();
      if (!form.reportValidity() || !settings.edenCalendar) return;
      const invalidTime = [...windowList.children].find(window => {
        const from = window.querySelector('[name="opens"]').value;
        const until = window.querySelector('[name="closes"]').value;
        return !from || !until || until <= from;
      });
      if (invalidTime) {
        const from = invalidTime.querySelector('[name="opens"]').value;
        const until = invalidTime.querySelector('[name="closes"]').value;
        const error = invalidTime.querySelector('[data-time-error]');
        if (!from || !until) error.textContent = 'Choose both a From and an Until time.';
        error.hidden = false;
        invalidTime.querySelector(from ? '[data-time="closes"]' : '[data-time="opens"]').focus();
        return;
      }
      clearTimeout(readinessTimer);
      note.removeAttribute('data-expiring');
      delete note.dataset.kind;
      const service = editing?.service || (optionsFromFacts().has(fields.service.value) ? fields.service.value : '');
      const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
      const duration = Number(fields.duration.value);
      const windows = [...windowList.children].map(window => ({
        days:[...window.querySelectorAll('[name="weekdays"]:checked')].map(box => Number(box.value)).sort((a, b) => a - b),
        opens:window.querySelector('[name="opens"]').value,
        closes:window.querySelector('[name="closes"]').value
      }));
      const days = windows.flatMap(window => window.days);
      if (!service || windows.some(window => !window.days.length || minutes(window.closes) - minutes(window.opens) < duration)) {
        note.textContent = 'Choose a service, days and hours that fit the appointment.';
        return;
      }
      if (days.length !== new Set(days).size) {
        note.textContent = 'Choose each day in only one set of hours.';
        return;
      }
      const settingsToSave = {p_service:service, p_duration:duration, p_notice:Number(fields.notice.value)};
      const [first] = windows;
      void update(settings.multipleWindows ? {...settingsToSave, p_windows:windows}
        : {...settingsToSave, p_enabled:true, p_weekdays:first.days, p_opens:first.opens, p_closes:first.closes});
    };
    select();
    render();
    if (!settings.edenCalendar) note.textContent = settings.canSelectEden
      ? 'Select Eden Calendar as the booking calendar to enable automatic booking.'
      : 'This beta uses Eden Calendar. Your location currently has a connected Google Calendar.';
  }

  function createBookingTimePicker(host) {
    const dialog = document.createElement('dialog');
    dialog.className = 'clinic-clock';
    dialog.setAttribute('aria-labelledby', 'clinic-clock-title');
    dialog.innerHTML = `
      <form method="dialog">
        <h2 id="clinic-clock-title" tabindex="-1" autofocus></h2>
        <div class="clinic-clock-entry">
          <label>Hour<input name="hour" type="number" min="1" max="12" required inputmode="numeric"></label>
          <span aria-hidden="true">:</span>
          <label>Minute<input name="minute" type="number" min="0" max="59" required inputmode="numeric"></label>
          <div class="clinic-clock-period" role="group" aria-label="AM or PM">
            <button type="button" class="clinic-secondary" data-period="AM">AM</button>
            <button type="button" class="clinic-secondary" data-period="PM">PM</button>
          </div>
        </div>
        <div class="clinic-clock-face" role="group" aria-label="Pick an hour">
          <div class="clinic-clock-hand" aria-hidden="true"></div>
        </div>
        <div class="clinic-clock-actions">
          <button type="button" class="clinic-secondary" data-cancel>Cancel</button>
          <button type="submit">Set time</button>
        </div>
      </form>`;
    host.append(dialog);
    const form = dialog.querySelector('form');
    const hour = form.elements.hour;
    const minute = form.elements.minute;
    const face = dialog.querySelector('.clinic-clock-face');
    const hand = dialog.querySelector('.clinic-clock-hand');
    const periodButtons = [...dialog.querySelectorAll('[data-period]')];
    const pad = value => String(value).padStart(2, '0');
    let target;
    let active = hour;
    let period = 'AM';
    const ticks = Array.from({length:12}, (_, index) => {
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'clinic-secondary';
      const angle = index * Math.PI / 6;
      tick.style.setProperty('--clock-x', 50 + 37 * Math.sin(angle) + '%');
      tick.style.setProperty('--clock-y', 50 - 37 * Math.cos(angle) + '%');
      tick.onclick = () => {
        const selectingHour = active === hour;
        active.value = tick.textContent;
        if (selectingHour) {
          showDial(minute);
          (ticks.find(button => button.getAttribute('aria-pressed') === 'true') || ticks[0]).focus();
        } else updateDial();
      };
      face.append(tick);
      return tick;
    });
    function updateDial() {
      const selectingHour = active === hour;
      const value = active.valueAsNumber;
      for (const [index, tick] of ticks.entries()) {
        const number = selectingHour ? index || 12 : index * 5;
        tick.textContent = selectingHour ? String(number) : pad(number);
        tick.setAttribute('aria-pressed', String(value === number));
      }
      hand.hidden = !active.validity.valid;
      hand.style.transform = Number.isFinite(value)
        ? 'rotate(' + (selectingHour ? value * 30 : value * 6) + 'deg)' : '';
    }
    function showDial(input) {
      active = input;
      hour.toggleAttribute('data-active', active === hour);
      minute.toggleAttribute('data-active', active === minute);
      face.setAttribute('aria-label', active === hour ? 'Pick an hour' : 'Pick minutes in five-minute steps');
      updateDial();
    }
    for (const input of [hour, minute]) {
      input.addEventListener('focus', () => showDial(input));
      input.addEventListener('input', () => showDial(input));
    }
    function setPeriod(value) {
      period = value;
      for (const button of periodButtons) button.setAttribute('aria-pressed', String(button.dataset.period === period));
    }
    for (const button of periodButtons) button.onclick = () => setPeriod(button.dataset.period);
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    form.onsubmit = event => {
      event.preventDefault();
      target.value = pad(hour.valueAsNumber % 12 + (period === 'PM' ? 12 : 0)) + ':' + pad(minute.valueAsNumber);
      target.dispatchEvent(new Event('input', {bubbles:true}));
      dialog.close();
    };
    return (label, input) => {
      target = input;
      const [hours, minutes] = (input.value || (label === 'From' ? '09:00' : '17:00')).split(':');
      hour.value = Number(hours) % 12 || 12;
      minute.value = minutes;
      setPeriod(Number(hours) >= 12 ? 'PM' : 'AM');
      dialog.querySelector('h2').textContent = 'Set ' + label.toLowerCase() + ' time';
      showDial(hour);
      dialog.showModal();
    };
  }

  function focusProfileControl(control) {
    control.focus({preventScroll:true});
    control.scrollIntoView({
      block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'
    });
  }

  function profileSetupRow(label, status, action) {
    const row = document.createElement('div');
    row.className = 'clinic-profile-row';
    const title = document.createElement('h3');
    title.textContent = label;
    status.className = 'clinic-profile-status';
    row.append(title, status, action);
    return row;
  }

  function renderClinicProfile() {
    const locationId = byId('clinic-location').value;
    const location = state.locations.find(row=>row.id===locationId);
    if (!location || !canManageClinic) return;
    const facts = byId('clinic-approved-facts');
    const factsStatus = document.createElement('span');
    factsStatus.id = 'clinic-profile-facts-status';
    factsStatus.textContent = facts.dataset.statusLabel || 'Checking…';
    factsStatus.dataset.setupState = facts.dataset.setupState || 'pending';
    const factsAction = channelButton('Edit clinic facts', () => {
      const field = facts.querySelector('textarea');
      if (field) focusProfileControl(field);
      else {
        facts.scrollIntoView({block:'start'});
        void loadApprovedClinicFacts();
      }
    }, true);
    factsAction.id = 'clinic-profile-facebook_messenger';

    const rows = channelSteps.map(({channel, link, badge}) => {
      const status = document.createElement('span');
      status.textContent = badge.textContent;
      status.title = badge.title;
      status.dataset.setupState = link.dataset.connected === 'true' ? 'ready'
        : link.dataset.connectionStatus === 'unconfigured' ? 'off' : 'pending';
      const action = channelButton({
        website_chat:'Open receptionist setup', facebook_messenger:'Open Messenger setup', ai_phone:'Open AI Phone setup'
      }[channel], () => {
        switchWorkspaceView('setup',true);
        link.click();
      }, true);
      action.id = 'clinic-profile-' + (channel === 'facebook_messenger' ? 'messenger-setup' : channel);
      return profileSetupRow(setupChannelLabels[channel], status, action);
    });
    const list = byId('clinic-profile-channels');
    const focused = list.contains(document.activeElement) && document.activeElement.id;
    list.replaceChildren(profileSetupRow('Clinic facts', factsStatus, factsAction), ...rows);
    if (focused) byId(focused)?.focus({preventScroll:true});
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

  function websiteSetup(row, detail, connection) {
    const locationId = byId('clinic-location').value;
    const harborlight = ['98db12cc-4f63-4118-83a4-105432924282', 'f53dcb0e-45ee-4547-baf1-e306797f055c'].includes(locationId);
    const receptionistUrl = harborlight ? 'https://clinicnet.live/clinic/harborlight/' : publishedWebsiteUrl;
    const pending = ['requested','verifying'].includes(connection?.status) || (!connection && publishedWebsite);
    const connected = connection?.status === 'connected';
    detail.textContent = connected ? 'Website requests are reaching Daily Action.' :
      pending ? 'Waiting for the first website request.' :
      canManageClinic ? 'Set up or resume your website receptionist.' : 'A clinic owner or admin can set up the receptionist.';
    if (!canManageClinic) return;
    if (!connected && !pending) {
      detail.classList.add('clinic-setup-note');
      detail.insertAdjacentHTML('afterbegin', workspaceIcon('chat'));
    }
    const actions = document.createElement('div');
    actions.className = 'clinic-receptionist-actions';
    row.append(actions);
    actions.append(channelButton('Back to clinic profile', () => {
      switchWorkspaceView('profile',true);
      focusProfileControl(byId('clinic-profile-title'));
    }, true));
    if (window.edenClinicPreview) {
      const editor = document.createElement('a');
      editor.className = 'clinic-messenger-primary-link';
      editor.href = 'https://clinicnet.live/clinic/?view=setup&setup=website_chat';
      editor.target = '_blank';
      editor.rel = 'noopener noreferrer';
      editor.textContent = 'Open live editor in a new tab';
      actions.append(editor);
    } else {
      actions.append(channelButton(publishedWebsite || connected ? 'Open AI receptionist editor' : 'Set up AI receptionist',openWebsiteSetup));
    }
    if (!pending && !connected && !receptionistUrl && connection) return;

    const instructions = document.createElement('details');
    instructions.className = 'clinic-website-connection';
    const existing = channelSteps.find(step=>step.channel==='website_chat').body.querySelector('.clinic-website-connection');
    instructions.dataset.location = locationId;
    instructions.open = existing?.dataset.location === locationId && existing.open;
    const title = document.createElement('summary');
    title.className = 'clinic-setup-note';
    title.innerHTML = workspaceIcon('setup') + 'Connect your AI receptionist to your website';
    instructions.append(title);
    const steps = document.createElement('ol');
    const copyStep = document.createElement('li');
    copyStep.textContent = receptionistUrl ? 'Copy your receptionist URL.' : 'Copy your published receptionist URL from the editor.';
    if (receptionistUrl) {
      const copyField = document.createElement('div');
      copyField.className = 'clinic-messenger-copy-field';
      const input = document.createElement('input');
      input.type = 'url';
      input.readOnly = true;
      input.value = receptionistUrl;
      input.setAttribute('aria-label','Receptionist URL');
      const copy = channelButton('Copy link',async button=>{
        try {
          await navigator.clipboard.writeText(input.value);
          button.textContent = 'Copied';
        } catch {
          input.focus();
          input.select();
          channelFeedback('website_chat','Copy the selected URL.');
        }
      },true);
      copyField.append(input,copy);
      copyStep.append(copyField);
    }
    steps.append(copyStep);
    for (const text of ['Add it to your website’s Book online or Chat button.', 'Try the button on your website.']) {
      const step = document.createElement('li');
      step.textContent = text;
      steps.append(step);
    }
    instructions.append(steps);
    if (pending) {
      const check = channelButton('Check inbox connection',checkWebsiteInbox,true);
      check.id = 'clinic-website-check-inbox';
      instructions.append(check);
    } else if (!connected) {
      instructions.append(channelButton('Request website connection',button=>requestConnection('website_chat',button),true));
    }
    row.append(instructions);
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
      detail.classList.add('clinic-setup-note');
      detail.insertAdjacentHTML('afterbegin', workspaceIcon('phone'));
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
    if (status === 'requested') return channel==='website_chat'
      ? ['Continue setup','Add the receptionist link to your website and verify inbox delivery.']
      : ['View request','Your setup request is still in progress.'];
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
    const banner = byId('clinic-connect-next');
    banner.hidden = !next;
    delete banner.dataset.guided;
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
    const banner = byId('clinic-connect-next');
    banner.hidden = false;
    banner.dataset.guided = 'true';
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
      const locationId = byId('clinic-location').value;
      if (welcomeReviews.has(locationId)) options.append(channelButton('Review Clinic Facts', () => {
        restoreFocus = false;
        dialog.close();
        switchWorkspaceView('profile', true);
        byId('clinic-profile-title').focus();
      }, true));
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
    if (messengerSetup?.selfServiceStatus === 'connected') {
      const paused = state.accounts.find(row => row.id === messengerSetup.accountId)?.messenger_paused;
      return { messengerSetup, guided, stage: 'connected', label: paused ? 'Automation paused' : 'Patient replies on' };
    }
    if (nextMessengerStep) return {
      messengerSetup, guided,
      stage: nextMessengerStep === 1 && !connection && !messengerSetup.pageUrl ? 'unconfigured' : 'messenger_setup',
      label: ['','Connect your Page','Clinic details needed','Ready to test','Test passed'][nextMessengerStep]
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
      const sample = latestMessengerSetupTest(guideInbox, messengerSetup);
      const newestUpdate = Math.max(...[connection?.updated_at, messengerSetup?.updatedAt, sample?.occurred_at]
        .map(Date.parse).filter(Number.isFinite));
      const updatedAt = new Date(newestUpdate);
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
        websiteSetup(row,detail,connection);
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
    link.className = 'clinic-messenger-inbox-link';
    link.dataset.conversation = String(hasConversation);
    link.innerHTML = workspaceIcon('chat') + (hasConversation ? 'Reply in Meta Inbox' : 'Open Meta Inbox');
    return link;
  }

  function bookingConfirmationRequest(event, revision, action) {
    const path = '/clinic/messenger/booking-confirmation';
    const scope = { accountId: event.account_id, locationId: event.location_id, eventKey: event.event_key, revision };
    return action ? request(path, { method: 'POST', body: JSON.stringify({ ...scope, retry: action === 'retry' }) })
      : request(path + '?' + new URLSearchParams(scope));
  }

  function bookingConfirmationStatus(event, revision) {
    const row = document.createElement('div');
    row.className = 'clinic-appointment-actions';
    const message = document.createElement('small');
    message.setAttribute('role', 'status');
    const send = channelButton('Send Messenger confirmation', async () => {
      const action = delivery === 'rejected' ? 'retry' : 'send';
      show('sending');
      try { show((await bookingConfirmationRequest(event, revision, action)).status); }
      catch { show('needs_review'); }
    });
    const check = channelButton('Check delivery', async () => {
      show('loading');
      try { show((await bookingConfirmationRequest(event, revision)).status); }
      catch { show('unavailable'); }
    }, true);
    let delivery;
    function show(next) {
      delivery = next;
      message.textContent = ({
        loading: 'Checking Messenger confirmation…', ready: 'Messenger confirmation is ready to send.',
        sending: 'Sending Messenger confirmation…', sent: 'Confirmation sent in Messenger.',
        rejected: 'Meta rejected the confirmation. The appointment is still booked.',
        needs_review: 'Messenger delivery needs review. Check the conversation before sending again.',
        claimed: 'Confirmation is being sent. Refresh to check delivery.',
        unavailable: 'Messenger confirmation is unavailable. Check the conversation.',
        skipped: 'No confirmation was sent. Check the appointment and Messenger conversation.',
        changed: 'The booking changed. Refresh to check the current appointment.'
      })[next] || 'Messenger confirmation needs review.';
      send.textContent = next === 'rejected' ? 'Retry Messenger confirmation' : 'Send Messenger confirmation';
      send.hidden = send.disabled = !['ready', 'rejected'].includes(next);
      check.hidden = !['claimed', 'needs_review', 'unavailable'].includes(next);
    }
    row.append(message, send, check);
    show('loading');
    bookingConfirmationRequest(event, revision).then(result => show(result.status), () => show('unavailable'));
    return row;
  }

  function messengerConfirmation(event, latest, messengerLink, previousPanel, visit) {
    if (event.channel !== 'facebook_messenger' || event.details?.demo === true ||
        latest?.action !== 'booked' || latest.recorded_action === 'cancelled' ||
        !Number.isFinite(Date.parse(latest.appointment_at))) return null;

    const href = messengerLink?.href || '';
    const timeUntil = Date.parse(latest.appointment_at) - Date.now();
    const reminderDue = timeUntil > 0 && timeUntil <= 48 * 60 * 60 * 1000;
    const reviewReschedule = Boolean(messengerLink && timeUntil > 0 && latest.recorded_action === 'rescheduled' &&
      latest.actor_user_id !== null);
    const version = Date.parse(latest.created_at);
    const reference = /^[a-f0-9]{64}$/.test(event.event_key) && Number.isFinite(version)
      ? event.event_key.slice(0, 12) + '-' + version : '';
    const checkin = event.details?.patientVisitCheckIn;
    const checkinStatus = checkin?.version === version ? {
      visited: 'Patient confirmed attendance',
      missed: 'Patient reported missing the visit'
    }[checkin.status] : '';
    const plansToAttend = !checkinStatus && event.details?.attendanceAcknowledgment?.version === version;
    const privateFeedback = event.details?.privateVisitFeedback?.version === version
      ? event.details.privateVisitFeedback.score : null;
    const completedAgo = Date.now() - Date.parse(visit?.completed_at);
    const feedbackDue = Boolean(reference && !privateFeedback && Date.parse(visit?.appointment_at) === Date.parse(latest.appointment_at) &&
      completedAgo >= 2 * 3600000 && completedAgo <= 7 * 86400000);
    const stateKey = [latest.appointment_at, href, reference, reminderDue, timeUntil > 86400000,
      plansToAttend, checkinStatus, privateFeedback, feedbackDue, reviewReschedule].join('|');
    if (previousPanel?.dataset.stateKey === stateKey) {
      return previousPanel;
    }

    const time = new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZone: clinicTimeZone(event.location_id),
      timeZoneName: 'shortOffset'
    }).format(new Date(latest.appointment_at));

    const panel = document.createElement('div');
    panel.className = 'clinic-messenger-confirmation';
    panel.dataset.stateKey = stateKey;
    const service = event.details?.service;
    const draft = document.createElement('textarea');
    draft.setAttribute('aria-label', 'Messenger message');
    draft.readOnly = true;
    draft.rows = 3;
    draft.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'clinic-appointment-actions';
    const feedback = document.createElement('small');
    feedback.setAttribute('role', 'status');
    if (messengerLink) {
      if (messengerLink.dataset.conversation === 'true') {
        messengerLink.innerHTML = workspaceIcon('chat') + 'Open Messenger conversation';
      }
      actions.append(messengerLink);
    }

    function copyMessage(label, message) {
      return channelButton(label, async button => {
        const body = typeof message === 'function' ? message() : message;
        if (button.disabled) return;
        button.disabled = true;
        feedback.textContent = '';
        try {
          await navigator.clipboard.writeText(body);
        } catch {
          draft.value = body;
          draft.hidden = false;
          draft.focus();
          draft.select();
          feedback.textContent = 'Text selected. Press ⌘C or Ctrl+C to copy it.';
          return;
        } finally {
          button.disabled = false;
        }
        draft.hidden = true;
        feedback.textContent = 'Message copied to the clipboard.';
      }, true);
    }
    if (reminderDue) {
      const reminder = 'A quick reminder from your clinic. Your ' + (service ? service + ' appointment' : 'appointment') +
        ' is on ' + time + '.' +
        (timeUntil > 86400000 ? ' If you need a different time, reply here and the clinic can help.' :
          ' If you can’t make it, please contact the clinic as soon as possible.');
      actions.classList.add('clinic-messenger-reminder-actions');
      actions.append(copyMessage('Copy Messenger reminder', reminder));
    }
    if (feedbackDue) {
      actions.append(copyMessage('Copy feedback request',
        'Thanks for visiting. How was your experience from 1 (poor) to 5 (excellent)? Reply RATE ' + reference +
        ' followed by your score. For example, RATE ' + reference + ' 4. You’re welcome to add a suggestion in a separate reply.'));
    }
    for (const text of [checkinStatus || (plansToAttend ? 'Plans to attend' : ''),
      privateFeedback ? 'Private feedback · ' + privateFeedback + '/5' : '']) {
      if (!text) continue;
      const status = document.createElement('small');
      status.textContent = text;
      if (text === 'Plans to attend') status.classList.add('clinic-live-label');
      panel.append(status);
    }
    panel.append(actions);
    if (messengerBookingConfirmationAvailable && reference && latest.recorded_action === 'booked' && timeUntil > 0) {
      panel.append(bookingConfirmationStatus(event, latest.created_at));
    }
    if (reviewReschedule) {
      const review = document.createElement('details');
      review.className = 'clinic-inbox-detail clinic-reschedule-message';
      const summary = document.createElement('summary');
      summary.textContent = 'Review Messenger confirmation';
      const body = 'Your ' + (service ? service + ' appointment' : 'appointment') +
        ' has been rescheduled to ' + time + '. See you then! 🙂';
      const preview = document.createElement('p');
      preview.textContent = body;
      const help = document.createElement('small');
      help.textContent = 'If the patient still needs an update, copy this confirmation and send it in Messenger.';
      if (staffMessengerConfirmationAvailable && reference) {
        const path = '/clinic/messenger/reschedule-confirmation';
        const scope = {
          accountId: event.account_id, locationId: event.location_id,
          eventKey: event.event_key, revision: latest.created_at
        };
        const editor = document.createElement('textarea');
        editor.rows = 3;
        editor.maxLength = 1000;
        editor.value = body;
        editor.setAttribute('aria-label', 'Reschedule confirmation message');
        const controls = document.createElement('div');
        controls.className = 'clinic-appointment-actions';
        help.setAttribute('role', 'status');
        const copy = copyMessage('Copy Messenger confirmation', () => editor.value.trim() || body);
        const send = channelButton('Send in Messenger', async () => {
          if (send.disabled || !editor.value.trim()) return;
          update('sending');
          try {
            const result = await request(path, {
              method: 'POST', body: JSON.stringify({ ...scope, text: editor.value.trim() })
            });
            update(result.status);
          } catch {
            update('needs_review');
          }
        });
        const messages = {
          loading: 'Checking Messenger availability…',
          ready: 'Review or edit the message before sending.',
          sending: 'Sending in Messenger…',
          sent: 'Sent in Messenger.',
          unavailable: 'Send from Messenger using the conversation link.',
          skipped: 'The message wasn’t sent. Check the appointment and Messenger conversation.',
          changed: 'This booking has changed. Refresh Daily Action before sending.',
          claimed: 'A send is in progress. Check the Messenger conversation before sending another message.',
          needs_review: 'Eden couldn’t verify delivery. Check the Messenger conversation before sending again.'
        };
        let delivery = 'loading';
        function update(next) {
          delivery = next;
          help.textContent = messages[next] || messages.unavailable;
          send.disabled = next !== 'ready' || !editor.value.trim();
          send.hidden = !['ready', 'sending', 'loading'].includes(next);
          editor.readOnly = ['sending', 'sent', 'changed', 'claimed'].includes(next);
          copy.hidden = ['sending', 'sent', 'changed'].includes(next);
        }
        editor.addEventListener('input', () => { send.disabled = delivery !== 'ready' || !editor.value.trim(); });
        update('loading');
        review.addEventListener('toggle', async () => {
          if (!review.open || !['loading', 'claimed'].includes(delivery)) return;
          try {
            const result = await request(path + '?' + new URLSearchParams(scope));
            update(result.status);
          } catch {
            update('unavailable');
          }
        });
        controls.append(send, copy);
        review.append(summary, editor, help, controls);
      } else {
        review.append(summary, preview, help, copyMessage('Copy Messenger confirmation', body));
      }
      panel.append(review);
    }
    panel.append(feedback, draft);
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

  function cancellationBookingKey(event) {
    return event.channel === 'facebook_messenger' && event.details?.messengerRequestAction === 'cancel'
      ? event.details.relatedRequestKey : null;
  }

  function cancellationFinished(event, followups) {
    const booking = followups.get(cancellationBookingKey(event));
    return booking?.recorded_action === 'cancelled' ||
      (booking?.recorded_action === 'restored' && Date.parse(booking.created_at) >= Date.parse(event.occurred_at));
  }

  function matchesCancellationSlot(event, booking) {
    const requested = requestedAppointmentValue(event.details.requestedTime);
    return Boolean(requested && booking?.action === 'booked' &&
      requested === clinicDateTimeValue(booking.appointment_at, clinicTimeZone(event.location_id)));
  }

  function rescheduleBookingKey(event) {
    return event.channel === 'facebook_messenger' && event.details?.messengerRequestAction === 'change_time'
      ? event.details.relatedRequestKey : null;
  }

  function matchesRequestedReschedule(event, booking) {
    const requested = requestedAppointmentValue(event.details?.requestedTime);
    return booking?.action === 'booked' && booking.recorded_action === 'rescheduled' &&
      Date.parse(booking.created_at) >= Date.parse(event.occurred_at) && Boolean(requested) &&
      requested === clinicDateTimeValue(booking.appointment_at, clinicTimeZone(event.location_id));
  }

  function renderInboxEvents(events, fallback, appointmentCards) {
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
      if (setupSample) title.textContent = 'Messenger setup test';
      const latest = state.followups.get(event.event_key);
      const originalKey = messengerTask ? event.details.relatedRequestKey : null;
      const originalBooking = originalKey && dailyEvents.find(item => item.event_key === originalKey &&
        item.account_id === event.account_id && item.location_id === event.location_id);
      const originalState = originalBooking && state.followups.get(originalKey);
      const cancellationRequest = messengerTask && event.details.messengerRequestAction === 'cancel';
      const linkedCancelled = cancellationRequest && originalState?.recorded_action === 'cancelled';
      const finished = cancellationRequest && cancellationFinished(event, state.followups);
      const linkedBooked = cancellationRequest && originalState?.action === 'booked' && !finished;
      const canCancelLinkedBooking = linkedBooked && matchesCancellationSlot(event, originalState);
      const combined = originalKey && appointmentCards.get(originalKey) === event.event_key;
      const rescheduleRequest = Boolean(rescheduleBookingKey(event));
      const linkedReschedule = rescheduleRequest && combined && originalState?.action === 'booked';
      const rescheduled = linkedReschedule && matchesRequestedReschedule(event, originalState);
      const canReschedule = linkedReschedule && !rescheduled && latest?.action !== 'handled' &&
        (latest?.action !== 'claimed' || latest.actor_user_id === state.session?.user?.id) &&
        !clinicVisits.has(originalKey) && Date.parse(originalState.appointment_at) > Date.now() &&
        Boolean(requestedAppointmentValue(event.details.requestedTime));
      if (linkedReschedule) title.textContent = rescheduled ? 'Messenger booking' : 'Messenger reschedule request';
      if (combined) row.dataset.originalBookingKey = originalKey;
      if (linkedCancelled) title.textContent = 'Messenger booking';
      const cancelled = latest?.recorded_action === 'cancelled';
      const ownClaim = latest?.action === 'claimed' && latest.actor_user_id === state.session?.user?.id;
      const assigneeName = clinicTeam.get(latest?.actor_user_id);
      const visit = clinicVisits.get(linkedReschedule ? originalKey : event.event_key);
      const statusLabel = visit ? 'Visit completed' : setupSample ? 'Setup test' :
        cancelled || linkedCancelled ? 'Cancelled' :
        rescheduled || latest?.recorded_action === 'rescheduled' ? 'Rescheduled' : finished ? 'Handled' :
        canReschedule && latest?.action !== 'claimed' ? 'Needs rescheduling' : needsFollowup ? ({
        booked: 'Booked',
        claimed: ownClaim ? 'Assigned to you' : 'Assigned to ' + (assigneeName || 'teammate'),
        handled: 'Handled'
      }[latest?.action] || {
        'call.followup_needed': 'Needs callback',
        'booking.requested': 'Needs confirmation',
        'inquiry.followup_needed': linkedBooked ? 'Needs cancellation' : 'Needs staff reply'
      }[event.kind]) : bookingStatus(event);
      const heading = document.createElement('div');
      heading.className = 'clinic-event-heading';
      heading.append(title);
      if (statusLabel) {
        const badge = document.createElement('span');
        badge.className = 'clinic-event-status';
        if (['Booked', 'Confirmed', 'Rescheduled', 'Visit completed'].includes(statusLabel)) badge.dataset.status = 'confirmed';
        if (statusLabel === 'Needs confirmation') badge.dataset.status = 'confirmation-needed';
        if (['Needs staff reply', 'Needs callback', 'Needs cancellation', 'Needs rescheduling'].includes(statusLabel)) badge.dataset.status = 'attention';
        if (statusLabel === 'Cancelled') badge.dataset.status = 'cancelled';
        badge.textContent = statusLabel;
        heading.append(badge);
      }
      const meta = document.createElement('small');
      meta.className = 'clinic-inbox-meta';
      const appointmentTime = Date.parse(latest?.appointment_at || event.details?.appointmentAt);
      const showAppointment = ['Booked', 'Confirmed', 'Rescheduled', 'Visit completed'].includes(statusLabel) &&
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
        const patientRescheduled = event.channel === 'facebook_messenger' &&
          latest?.recorded_action === 'rescheduled' && latest.actor_user_id === null;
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
          service.textContent = event.details.service.trim().replace(/^\p{L}/u, initial => initial.toUpperCase());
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
        if (event.details?.bookingFor) {
          const patient = document.createElement('p');
          patient.textContent = 'For the visitor’s ' + event.details.bookingFor;
          details.append(patient);
        }
        if (linkedReschedule && !rescheduled) {
          const current = document.createElement('small');
          current.textContent = 'Current appointment · ' + new Date(originalState.appointment_at).toLocaleString(undefined, {
            dateStyle: 'medium', timeStyle: 'short', timeZone
          });
          row.append(current);
          if (event.details?.rescheduleReportedByPhone === true) {
            const phone = document.createElement('small');
            phone.textContent = 'Patient says the clinic arranged the change by phone.';
            row.append(phone);
          }
        }
        if (event.details?.requestedTime) {
          const timing = document.createElement('small');
          timing.textContent = (rescheduled ? 'Rescheduled to' : linkedReschedule ? 'Requested new time' : patientRescheduled ? 'Original requested time' : linkedBooked || linkedCancelled ? 'Appointment time' : 'Requested time') +
            ' · ' + event.details.requestedTime;
          (patientRescheduled ? details : row).append(timing);
        }
        if (event.details?.backupRequestedTime && event.details.backupRequestedTime !== event.details.requestedTime) {
          const backup = document.createElement('small');
          backup.textContent = 'Backup time · ' + event.details.backupRequestedTime;
          (patientRescheduled ? details : row).append(backup);
        }
        if (patientRescheduled) {
          const change = document.createElement('small');
          change.textContent = 'Patient rescheduled via Messenger';
          const priorTime = Date.parse(latest.previous_appointment_at);
          if (Number.isFinite(priorTime) && Number.isFinite(appointmentTime)) {
            const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone });
            const timeStyle = { timeStyle: 'short', timeZone };
            const format = new Intl.DateTimeFormat(undefined, day.format(priorTime) === day.format(appointmentTime)
              ? timeStyle : { ...timeStyle, dateStyle: 'medium' });
            change.textContent += ' · ' + format.format(priorTime) + ' → ' + format.format(appointmentTime);
          }
          row.append(change);
        }
        if (event.details?.demo !== true && originalBooking?.details?.demo !== true) {
          appendPatientDetails(details, {
            patientName: patientName(event.details) || patientName(originalBooking?.details),
            contact: event.details?.contact || originalBooking?.details?.contact
          });
        }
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
        const bookingForCard = linkedReschedule ? originalBooking : event;
        const bookingState = linkedReschedule ? originalState : latest;
        const confirmation = messengerConfirmation(bookingForCard, bookingState, messengerLink,
          previous?.querySelector('.clinic-messenger-confirmation'), visit);
        if (messengerLink && !confirmation) {
          const line = document.createElement('small');
          line.append(messengerLink);
          details.append(line);
        }
        if (cancellationRequest) {
          const note = document.createElement('p');
          note.className = 'clinic-cancellation-note';
          if (linkedCancelled) {
            note.textContent = 'The time was released in Eden Calendar.';
            if (messengerLink) {
              messengerLink.textContent = event.details.senderId ? 'Message patient in Messenger' : 'Open Meta Inbox';
              note.append(' ', messengerLink);
            }
          } else if (finished) {
            note.textContent = 'The clinic restored the booking.';
          } else if (canCancelLinkedBooking) {
            note.textContent = 'This appointment is still booked. Cancel the booking to free the slot in Eden Calendar.';
          } else if (linkedBooked) {
            note.textContent = 'Review the time on the original booking before cancelling.';
          } else {
            note.textContent = 'Review the appointment in Eden Calendar before marking this request handled.';
          }
          row.append(note);
        }
        if (rescheduled && messengerLink) {
          const note = document.createElement('p');
          note.className = 'clinic-cancellation-note';
          const reply = messengerLink.cloneNode(true);
          reply.textContent = 'Message patient in Messenger';
          note.append('Time updated in Eden Calendar. ', reply);
          row.append(note);
        }
        if (originalBooking && !combined) {
          const original = document.createElement('button');
          original.type = 'button';
          original.className = 'clinic-secondary';
          original.textContent = cancellationRequest ? 'Open original booking' : 'Open original request';
          original.addEventListener('click', () => openBookedActivity(originalKey, false, originalState?.action === 'booked' ? 'booked' : 'all'));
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
        const hasVisitControls = visitRecordsAvailable && bookingState?.action === 'booked' && bookingForCard.details?.demo !== true &&
          bookingState.appointment_at && Date.parse(bookingState.appointment_at) <= Date.now();
        if (hasVisitControls) {
          ClinicRescue.visitControls(row, {event:bookingForCard, latest:bookingState, visit, events:dailyEvents, client:state.client,
            currency:()=>state.visitCurrency,timezone:clinicTimeZone(event.location_id),
            refresh:() => refreshActivity()});
        }
        const actions = linkedCancelled && combined ? [['restore-linked', 'Restore booking']] :
          rescheduled && !visit ? [['reschedule-linked', 'Change time'], ['cancel-linked', 'Cancel booking']] :
          visit || finished ? [] : cancelled ? [['restored', 'Restore booking']] :
          latest?.action === 'booked' ? [['rescheduled', 'Change time'], ['cancelled', 'Cancel booking']] :
          latest?.action === 'claimed' ? (ownClaim ? [
            ...(messengerTask ? [] : [['booked', event.kind === 'booking.requested' ? 'Confirm booking' : 'Book from inquiry']]),
            ['reopened', 'Release assignment'], ['handled', 'Mark handled']
          ] : []) :
          latest?.action === 'handled' ? [['reopened', 'Reopen']] :
          [['claimed', 'Assign to me'], ['handled', 'Mark handled']];
        if (!messengerTask && (!latest || latest.action === 'reopened') &&
            ['booking.requested', 'inquiry.followup_needed'].includes(event.kind)) {
          const label = event.kind === 'booking.requested' ? 'Confirm booking' : 'Book from inquiry';
          if (event.kind === 'booking.requested' || event.details?.requestedTime) actions.unshift(['booked', label]);
          else actions.push(['booked', label]);
        }
        const canAssign = !latest || ['claimed', 'reopened'].includes(latest.action);
        if (!finished && !rescheduled && canManageClinic && canAssign) {
          if (assignmentOptions(latest).length) {
            actions.push(['assign', latest?.action === 'claimed' ? 'Reassign' : 'Assign to teammate']);
          } else if (clinicTeamAvailable && isClinicOwner && clinicTeam.size === 1) {
            actions.push(['invite', 'Invite a teammate']);
          }
        }
        if (canReschedule) actions.unshift(['reschedule-linked', 'Reschedule']);
        if (canCancelLinkedBooking) actions.unshift(['cancel-linked', 'Cancel booking']);
        if (actions.length) {
          const controls = document.createElement('div');
          controls.className = 'clinic-inbox-controls';
          const more = document.createElement('details');
          more.className = 'clinic-inbox-more clinic-inbox-more-row';
          more.open = previous?.querySelector('.clinic-inbox-more')?.open || false;
          const moreLabel = document.createElement('summary');
          moreLabel.textContent = 'More actions';
          const secondary = document.createElement('div');
          more.append(moreLabel,secondary);
          for (const [index,[action,label]] of actions.entries()) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'clinic-followup-button';
            const primary = index === 0 && !hasVisitControls && action !== 'restore-linked';
            if (!primary) button.classList.add('clinic-secondary');
            button.textContent = label;
            button.addEventListener('click', () => {
              if (action === 'cancel-linked') {
                showAppointmentEditor(originalBooking, controls, button, 'cancelled', originalState, event.event_key);
              } else if (action === 'reschedule-linked') {
                showAppointmentEditor(originalBooking, controls, button, 'rescheduled', originalState,
                  event.event_key, canReschedule ? event : undefined);
              } else if (action === 'restore-linked') {
                showAppointmentEditor(originalBooking, controls, button, 'restored', originalState);
              } else if (['booked', 'rescheduled', 'cancelled', 'restored'].includes(action)) {
                showAppointmentEditor(event, controls, button, action, latest);
              } else if (action === 'assign') showAssignmentEditor(event, latest, controls, button);
              else if (action === 'invite') openTeammateInvite();
              else updateFollowup(event, action, controls);
            });
            (primary || actions.length <= 2 ? controls : secondary).append(button);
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
    const eventsByKey = new Map(events.map(event => [event.event_key, event]));
    const appointmentCards = new Map();
    const duplicateRequests = new Set();
    // Prefer an actionable cancellation, then the most recent reschedule request for the same booking.
    const requests = events.filter(event => cancellationBookingKey(event) || rescheduleBookingKey(event))
      .sort((a, b) => Number(Boolean(cancellationBookingKey(b))) - Number(Boolean(cancellationBookingKey(a))) ||
        Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    for (const event of requests) {
      const cancelling = cancellationBookingKey(event);
      const key = cancelling || rescheduleBookingKey(event);
      const original = key && eventsByKey.get(key);
      if (!original || original.account_id !== event.account_id || original.location_id !== event.location_id) continue;
      const booking = followups.get(key);
      if (cancelling && booking?.recorded_action !== 'cancelled' &&
          (cancellationFinished(event, followups) || !matchesCancellationSlot(event, booking))) continue;
      if (!cancelling && booking?.action !== 'booked' && booking?.recorded_action !== 'cancelled') continue;
      if (appointmentCards.has(key) || (!cancelling && booking?.recorded_action === 'cancelled')) {
        duplicateRequests.add(event.event_key);
      } else {
        appointmentCards.set(key, event.event_key);
      }
    }
    const activity = events.filter(event => !isMessengerSetupSample(event) && !duplicateRequests.has(event.event_key));
    const attention = activity.filter(event => {
      if (!event.event_key || !followupKinds.includes(event.kind) || cancellationFinished(event, followups) ||
          matchesRequestedReschedule(event, followups.get(rescheduleBookingKey(event)))) return false;
      const action = followups.get(event.event_key)?.action;
      return !action || action === 'reopened';
    });
    const assigned = activity.filter(event => {
      const latest = followups.get(event.event_key);
      return latest?.action === 'claimed' && latest.actor_user_id === userId && !cancellationFinished(event, followups) &&
        !matchesRequestedReschedule(event, followups.get(rescheduleBookingKey(event)));
    });
    const booked = activity.filter(event => {
      const followup = followups.get(event.event_key);
      return followup?.recorded_action !== 'cancelled' &&
        (followup?.action === 'booked' || bookingStatus(event) === 'Confirmed');
    });
    const displayedBookings = booked.map(event => {
      const linked = eventsByKey.get(appointmentCards.get(event.event_key));
      return linked || event;
    });
    const setupTests = events.filter(isMessengerSetupSample);
    return {activity:activity.filter(event => !appointmentCards.has(event.event_key)),
      attention,assigned,booked:displayedBookings,setupTests,appointmentCards};
  }

  function renderDailyInbox(targetKey) {
    const {activity,attention,assigned,booked,setupTests,appointmentCards} = inboxGroups(dailyEvents,state.followups,state.session?.user?.id);
    byId('clinic-attention-count').textContent = String(attention.length);
    const missedCalls = attention.filter(event=>event.kind==='call.followup_needed').length;
    byId('clinic-home-attention').textContent = missedCalls===attention.length && missedCalls
      ? missedCalls + (missedCalls===1 ? ' missed call needs a callback' : ' missed calls need a callback')
      : attention.length ? attention.length + (attention.length===1 ? ' inquiry needs attention' : ' inquiries need attention')
      : 'No inquiries need attention';
    renderWorkspaceAlerts(activity, attention, booked);
    const urgent = new Set(attention);
    const views = {
      all: [[...attention, ...activity.filter(event => !urgent.has(event))], 'No activity yet for this location.'],
      attention: [attention, 'No unclaimed inquiries need follow-up.'],
      assigned: [assigned, 'No inquiries are assigned to you.'],
      booked: [booked, 'No confirmed bookings in recent activity.'],
      tests: [setupTests, 'No Messenger setup tests in recent activity for this location. This filter shows results from private setup tests. Check All activity for regular Messenger inquiries.']
    };
    for (const button of inboxFilters) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === inboxFilter));
      if (button.dataset.filter === 'attention') button.textContent = 'Needs attention (' + attention.length + ')';
    }
    const [events, fallback] = views[inboxFilter];
    if (targetKey) {
      const displayKey = events.some(event => event.event_key === targetKey) ? targetKey : appointmentCards.get(targetKey);
      const index = events.findIndex(event => event.event_key === displayKey);
      if (index >= 0) inboxPage = Math.floor(index / inboxPageSize);
    }
    const pageCount = Math.ceil(events.length / inboxPageSize);
    inboxPage = Math.min(inboxPage, Math.max(0, pageCount - 1));
    const start = inboxPage * inboxPageSize;
    renderInboxEvents(events.slice(start, start + inboxPageSize), fallback, appointmentCards);
    if (pageCount <= 1) return;

    const container = byId('clinic-inbox');
    const pager = document.createElement('nav');
    pager.className = 'clinic-appointment-actions clinic-inbox-pages';
    pager.setAttribute('aria-label', 'Activity inbox pages');
    const range = document.createElement('span');
    range.textContent = (start + 1) + '–' + Math.min(start + inboxPageSize, events.length) + ' of ' + events.length;
    for (const [label, offset] of [['Previous', -1], ['Next', 1]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'clinic-secondary';
      button.textContent = label;
      const nextPage = inboxPage + offset;
      button.disabled = nextPage < 0 || nextPage >= pageCount;
      button.addEventListener('click', () => {
        inboxPage = nextPage;
        renderDailyInbox();
        const first = container.querySelector('article');
        first.tabIndex = -1;
        first.focus();
      });
      if (offset === 1) pager.append(range);
      pager.append(button);
    }
    container.append(pager);
  }

  function openBookedActivity(eventKey, showConfirmation = false, filter = 'booked') {
    const locate = () => [...byId('clinic-inbox').children].find(row => row.dataset.eventKey === eventKey);
    let card = locate();
    if (!card) {
      inboxFilter = filter;
      renderDailyInbox(eventKey);
      card = locate();
      if (!card) card = [...byId('clinic-inbox').children].find(row => row.dataset.originalBookingKey === eventKey);
    }
    if (!card) return false;
    const confirmation = showConfirmation && card.querySelector('.clinic-messenger-confirmation');
    const review = showConfirmation === 'reschedule' && confirmation?.querySelector('.clinic-reschedule-message');
    if (review) review.open = true;
    const target = review ? review.querySelector('summary') : confirmation?.querySelector?.('button') || card;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function mergeDailyActivity(inbox, bookings) {
    const byKey = new Map(inbox.filter(event => event.event_key).map(event => [event.event_key, event]));
    for (const booking of bookings) {
      if (!byKey.has(booking.event_key) && booking.event_key && booking.details?.demo !== true) {
        byKey.set(booking.event_key, booking);
      }
    }
    return [...byKey.values(), ...inbox.filter(event => !event.event_key)]
      .filter(event => !['comment.draft', 'comment.messenger_started'].includes(event.kind))
      .sort((a, b) => (Date.parse(b.occurred_at) || 0) - (Date.parse(a.occurred_at) || 0));
  }

  function renderDailyWork(inbox, bookings, locationId) {
    if (inboxLocation !== locationId) {
      inboxPage = 0;
      inboxLocation = locationId;
    }
    if (manualBooking && (manualBooking.locationId !== locationId ||
        manualBooking.accountId !== byId('clinic-account').value)) closeManualBooking();
    dailyEvents = mergeDailyActivity(inbox, bookings);
    renderDailyInbox();
    renderTodayAppointments(locationId);
    daily.hidden = false;
    updateHeroAction();
  }

  function renderTodayAppointments(locationId) {
    const timeZone = clinicTimeZone(locationId);
    const dateLabel = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'full' });
    const timeLabel = new Intl.DateTimeFormat(undefined, { timeZone, timeStyle: 'short' });
    const now = Date.now();
    const today = dateLabel.format(now);
    const list = byId('clinic-today');
    const nextSlot = byId('clinic-today-next');
    const calendarTest = window.edenClinicPreview && messengerSetups.some(setup =>
      setup.locationId === locationId && setup.accountId === byId('clinic-account').value && setup.calendarTest);
    renderDailyTimeFinder(list, calendarTest ? locationId : null);
    renderNativeCalendarButton(nextSlot, locationId, calendarTest);
    nextSlot.replaceChildren();
    list.replaceChildren();

    const appointments = dailyEvents.flatMap(event => {
      const latest = state.followups.get(event.event_key);
      const test = event.details?.demo === true;
      const calendarBooking = event.kind === 'booking.updated' && event.status === 'CONFIRMED' &&
        (event.details?.calendarEventId || event.details?.nativeCalendar);
      if (test && !(calendarTest && calendarBooking)) return [];
      if (event.kind === 'booking.cancelled' || latest?.recorded_action === 'cancelled' || latest?.action === 'cancelled') return [];
      const date = Date.parse(latest?.action === 'booked' ? latest.appointment_at :
        calendarBooking ? event.details.appointmentAt : '');
      return Number.isFinite(date) && dateLabel.format(date) === today ? [{ event, date, test }] : [];
    }).sort((a, b) => a.date - b.date);

    const liveCount = appointments.filter(item => !item.test).length;
    byId('clinic-today-count').textContent = String(liveCount);
    byId('clinic-home-appointments').textContent = liveCount + (liveCount === 1 ? ' appointment today' : ' appointments today');
    if (!appointments.length) {
      empty(nextSlot, 'No confirmed appointments today.');
      return;
    }
    const next = appointments.find(item => !item.test && item.date >= now) ||
      (calendarTest && appointments.find(item => item.test && item.date >= now));
    for (const item of appointments) {
      const { event, date, test } = item;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'clinic-event clinic-secondary clinic-today-booking';
      if (item === next) row.dataset.next = 'true';
      const title = document.createElement('strong');
      const name = patientName(event.details);
      const service = event.details?.service;
      title.textContent = name || service || event.summary || 'Appointment';
      const time = document.createElement('small');
      time.textContent = [item === next && 'Next appointment', timeLabel.format(date),
        name && service, test ? 'Test appointment' : bookingSourceLabels[event.channel] || event.channel]
        .filter(Boolean).join(' · ');
      row.append(time, title);
      row.addEventListener('click', () => openBookedActivity(event.event_key, false, test ? 'all' : 'booked'));
      (item === next ? nextSlot : list).append(row);
    }
  }

  function renderNativeCalendarButton(scope, locationId, calendarTest) {
    const previous = scope.parentElement.querySelector('[data-native-calendar-button]');
    const accountId = byId('clinic-account').value;
    const userId = state.session?.user?.id;
    const key = [userId, accountId, locationId, calendarTest].join(':');
    if (locationId && previous?.dataset.nativeCalendarButton === key) return;
    previous?.remove();
    if (!locationId) return;
    const button = channelButton('Open Eden Calendar', () => {
      openNativeCalendar(button, locationId, accountId, userId, calendarTest);
    }, true);
    button.dataset.nativeCalendarButton = key;
    button.classList.add('clinic-today-calendar');
    scope.after(button);
  }

  function openNativeCalendar(trigger, locationId, accountId, userId, calendarTest) {
    const timeZone = clinicTimeZone(locationId);
    const today = clinicDateTimeValue(new Date().toISOString(), timeZone).slice(0, 10);
    let week = new Date(today + 'T12:00:00Z');
    week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
    const path = '/clinic/pilots/native-calendar';
    const dialog = document.createElement('dialog');
    dialog.className = 'clinic-journey clinic-native-calendar';
    dialog.setAttribute('aria-labelledby', 'clinic-native-calendar-title');
    dialog.innerHTML = `<header class="clinic-native-calendar-header">
        <h2 id="clinic-native-calendar-title" tabindex="-1">Eden Calendar</h2>
      </header>
      <p data-calendar-scope></p>
      <div class="clinic-appointment-actions" data-calendar-nav></div>
      <p role="status" data-calendar-feedback></p>
      <section data-calendar-week aria-label="Week schedule"></section>
      <form class="clinic-form" hidden>
        <fieldset>
          <legend></legend>
          <label data-entry-title>Name<input name="title" maxlength="120"></label>
          <label data-entry-service>Service<input name="service" maxlength="100"></label>
          <label data-entry-start>Local date and time<input type="datetime-local" name="localStart"></label>
          <label data-entry-minutes>Duration in minutes<input type="number" name="minutes" min="5" max="1440" step="1"></label>
          <div class="clinic-appointment-actions">
            <button type="submit">Save</button><button type="button" class="clinic-secondary" data-entry-back>Back to week</button>
          </div>
        </fieldset>
      </form>`;
    const field = name => dialog.querySelector('[data-calendar-' + name + ']');
    field('scope').textContent = calendarTest ? 'Fictional appointments only' : 'Appointments confirmed in Daily Action';
    const nav = field('nav'), feedback = field('feedback'), list = field('week');
    const form = dialog.querySelector('form');
    const fields = form.querySelector('fieldset');
    const submit = form.querySelector('[type="submit"]');
    const weekLabel = document.createElement('p');
    let draft, busy = false, readId = 0;
    const localClock = new Intl.DateTimeFormat(undefined, { timeZone, timeStyle:'short' });
    const dayLabel = new Intl.DateTimeFormat(undefined, {
      timeZone:'UTC', weekday:'long', month:'short', day:'numeric'
    });
    const isoDay = day => day.toISOString().slice(0, 10);
    const current = () => dialog.open && state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;

    function edit(action, kind, entry) {
      draft = { locationId, id:entry?.id || crypto.randomUUID(), action, kind, revision:entry?.revision };
      form.reset();
      const adding = action === 'add';
      const appointment = kind === 'appointment';
      const timing = action !== 'cancel';
      const title = adding ? (appointment ? 'Book a test appointment' : 'Block time') :
        (timing ? 'Move ' : 'Cancel ') + (appointment ? 'appointment' : 'time block');
      form.querySelector('legend').textContent = title + (entry ? ' · ' + entry.title : '');
      submit.textContent = timing ? 'Save' : 'Confirm cancellation';
      for (const [label, input, active] of [
        ['title', 'title', adding], ['service', 'service', adding && appointment],
        ['start', 'localStart', timing], ['minutes', 'minutes', timing]
      ]) {
        form.querySelector('[data-entry-' + label + ']').hidden = !active;
        form.elements[input].disabled = !active;
        form.elements[input].required = active;
      }
      form.elements.minutes.value = entry ? Math.round((Date.parse(entry.ends_at) - Date.parse(entry.starts_at)) / 60000) : 30;
      if (entry) form.elements.localStart.value = clinicDateTimeValue(entry.starts_at, timeZone);
      else if (isoDay(week) > today) form.elements.localStart.value = isoDay(week) + 'T10:00';
      ++readId;
      feedback.textContent = '';
      list.hidden = nav.hidden = weekLabel.hidden = true;
      form.hidden = false;
      (adding ? form.elements.title : timing ? form.elements.localStart : submit).focus();
    }

    function showWeek() {
      draft = undefined;
      form.hidden = true;
      list.hidden = nav.hidden = weekLabel.hidden = false;
    }

    async function readWeek(message) {
      const attempt = ++readId;
      const start = isoDay(week);
      const days = Array.from({length:7}, (_, index) => new Date(week.getTime() + index * 86400000));
      weekLabel.textContent = dayLabel.format(days[0]) + ' – ' + dayLabel.format(days[6]);
      list.replaceChildren();
      feedback.textContent = message || 'Loading week…';
      try {
        let entries;
        let attending = new Set();
        if (calendarTest) {
          entries = await request(path + '?' + new URLSearchParams({locationId, week:start}), {cache:'no-store'});
        } else {
          const scope = {p_account_id:accountId, p_location_id:locationId, p_week:start};
          const [calendar, attendance] = await Promise.all([
            state.client.rpc('read_clinic_workspace_calendar', scope),
            state.client.rpc('read_clinic_calendar_attendance', {p_account:accountId, p_location:locationId, p_week:start})
          ]);
          if (calendar.error) throw calendar.error;
          entries = calendar.data || [];
          attending = new Set((attendance.data || []).filter(entry => entry.plans_to_attend).map(entry => entry.id));
        }
        if (!current() || attempt !== readId) return;
        for (const day of days) {
          const section = document.createElement('section');
          section.className = 'clinic-native-day';
          const heading = document.createElement('h3');
          heading.textContent = dayLabel.format(day);
          section.append(heading);
          const matching = entries.filter(entry => {
            const entryDay = clinicDateTimeValue(entry.starts_at, timeZone).slice(0, 10);
            return isoDay(day) === (entryDay < start ? start : entryDay);
          });
          if (!matching.length) {
            const label = document.createElement('p');
            label.textContent = 'No entries';
            section.append(label);
          }
          for (const entry of matching) {
            const row = document.createElement('article');
            const label = document.createElement('p');
            const title = entry.title?.trim();
            const service = entry.kind === 'block' ? 'Blocked' :
              entry.service?.trim().replace(/^\p{L}/u, letter => letter.toLocaleUpperCase());
            const time = localClock.format(new Date(entry.starts_at)) + ' – ' +
              localClock.format(new Date(entry.ends_at));
            const distinctTitle = title?.toLocaleLowerCase() !== service?.toLocaleLowerCase() ? title : '';
            label.textContent = [time, distinctTitle, service, attending.has(entry.id) ? 'Plans to attend' : ''].filter(Boolean).join(' · ');
            row.append(label);
            if (calendarTest) {
              const actions = document.createElement('div');
              actions.className = 'clinic-appointment-actions';
              actions.append(channelButton('Move', () => edit('move', entry.kind, entry), true),
                channelButton(entry.kind === 'block' ? 'Remove block' : 'Cancel appointment',
                  () => edit('cancel', entry.kind, entry), true));
              row.append(actions);
            }
            section.append(row);
          }
          list.append(section);
        }
        feedback.textContent = message || '';
      } catch {
        if (current() && attempt === readId) feedback.textContent = 'Couldn’t load this week. Try Refresh week.';
      }
    }

    function changeWeek(days) {
      week.setUTCDate(week.getUTCDate() + days);
      void readWeek();
    }

    nav.append(channelButton('Previous week', () => changeWeek(-7), true),
      channelButton('Next week', () => changeWeek(7), true),
      channelButton('Refresh week', () => readWeek(), true));
    if (calendarTest) nav.append(channelButton('Book appointment', () => edit('add', 'appointment')),
      channelButton('Block time', () => edit('add', 'block'), true));
    nav.after(weekLabel);
    form.querySelector('[data-entry-back]').addEventListener('click', () => {
      showWeek();
      void readWeek();
      nav.querySelector('button').focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!draft || busy || !current()) return;
      const payload = { ...draft,
        title:form.elements.title.value.trim(), service:form.elements.service.value.trim(),
        localStart:form.elements.localStart.value, minutes:Number(form.elements.minutes.value) };
      busy = fields.disabled = true;
      feedback.textContent = 'Saving…';
      try {
        await request(path, {method:'POST', body:JSON.stringify(payload)});
        if (!current()) return;
        if (payload.action !== 'cancel') {
          week = new Date(payload.localStart.slice(0, 10) + 'T12:00:00Z');
          week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
        }
        showWeek();
        void readWeek(payload.action === 'cancel' ? 'Entry removed from the schedule.' : 'Saved to Eden Calendar.');
        void refreshActivity(true).catch(() => {});
        nav.querySelector('button').focus();
      } catch (error) {
        if (current()) feedback.textContent = error.status === 409
          ? 'That time overlaps or the entry has changed. Choose another time or return to the week and refresh.'
          : 'Couldn’t confirm the save. Retry the same details or return to the week to check.';
      } finally { busy = fields.disabled = false; }
    });
    const close = channelButton('Close calendar', () => { if (!busy) dialog.close(); }, true);
    dialog.querySelector('.clinic-native-calendar-header').append(close);
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus({preventScroll:true});
    }, {once:true});
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('h2').focus();
    void readWeek();
  }

  function renderDailyTimeFinder(scope, locationId) {
    const existing = scope.parentElement.querySelector('.clinic-time-finder');
    const scopeKey = [state.session?.user?.id, byId('clinic-account').value, locationId].join(':');
    if (locationId && existing?.dataset.scope === scopeKey) return;
    existing?.remove();
    if (!locationId) return;

    const panel = document.createElement('details');
    panel.className = 'clinic-time-finder';
    panel.dataset.scope = scopeKey;
    panel.innerHTML = `<summary>Find a time</summary>
      <p data-time-source>Eden-managed test slots · Philippine time</p>
      <div class="clinic-time-finder-fields">
        <label>Date<input type="date"></label>
        <label>Time of day<select>
          <option value="">Any time</option><option value="morning">Morning (before noon)</option>
          <option value="afternoon">Afternoon (noon onward)</option>
        </select></label>
        <button type="button" class="clinic-secondary">Refresh times</button>
      </div>
      <p role="status"></p><div data-time-options></div>
      <form hidden class="clinic-form clinic-time-booking">
        <fieldset>
          <legend>Confirm test booking</legend>
          <p data-selected-time></p>
          <label>Fictional patient name<input name="patientName" maxlength="80" required value="Test Patient"></label>
          <div class="clinic-appointment-actions">
            <button type="submit">Confirm test booking</button>
            <button type="button" class="clinic-secondary" data-cancel-booking>Choose another time</button>
          </div>
        </fieldset>
      </form><p role="status" data-booking-feedback></p>`;
    const date = panel.querySelector('input');
    const period = panel.querySelector('select');
    const refresh = panel.querySelector('button');
    const status = panel.querySelector('[role="status"]');
    const results = panel.querySelector('[data-time-options]');
    const form = panel.querySelector('form');
    const fields = form.querySelector('fieldset');
    const name = form.elements.patientName;
    const cancel = form.querySelector('[data-cancel-booking]');
    const submit = form.querySelector('[type="submit"]');
    const feedback = panel.querySelector('[data-booking-feedback]');
    function current() {
      return panel.isConnected && scopeKey ===
        [state.session?.user?.id, byId('clinic-account').value, byId('clinic-location').value].join(':');
    }
    const timeZone = 'Asia/Manila';
    const dateKey = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });
    const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' });
    const clock = new Intl.DateTimeFormat(undefined, {
      timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
    });
    let slots = [];
    let terms;
    let canBook = false;
    let booking;

    function choose(slot) {
      if (booking || !current()) return;
      booking = { start:slot, requestId:crypto.randomUUID(), locationId, expected:terms };
      feedback.textContent = '';
      form.querySelector('[data-selected-time]').textContent =
        clock.format(new Date(slot)) + ' · Philippine time · ' + terms.service + ' · ' + terms.durationMinutes + ' minutes';
      form.hidden = false;
      results.hidden = true;
      refresh.disabled = date.disabled = period.disabled = true;
      name.focus();
    }

    function closeBooking() {
      booking = undefined;
      form.reset();
      form.hidden = true;
      results.hidden = false;
      refresh.disabled = date.disabled = period.disabled = false;
      name.readOnly = cancel.disabled = false;
      submit.textContent = 'Confirm test booking';
    }

    cancel.addEventListener('click', () => {
      closeBooking();
      results.querySelector('button')?.focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!booking || fields.disabled || !current()) return;
      const patientName = booking.patientName || name.value.trim();
      if (!patientName) {
        feedback.textContent = 'Enter a fictional patient name.';
        name.focus();
        return;
      }
      booking.patientName = patientName;
      fields.disabled = true;
      feedback.textContent = 'Confirming the test appointment…';
      try {
        const result = await request('/clinic/pilots/calendar/staff-booking', {
          method:'POST', body:JSON.stringify(booking)
        });
        if (!current()) return;
        if (result.status !== 'CONFIRMED' || result.start !== booking.start) throw Error('Missing confirmation');
        closeBooking();
        feedback.textContent = 'Test appointment confirmed for ' + clock.format(new Date(result.start)) + ' (Philippine time).';
        refresh.focus();
        await Promise.allSettled([loadTimes(), refreshActivity(true)]);
      } catch (error) {
        if (!current()) return;
        if (error.status === 409) {
          closeBooking();
          feedback.textContent = 'That time is no longer available or the booking settings changed. Choose another opening below.';
          refresh.focus();
          await loadTimes();
        } else {
          name.readOnly = cancel.disabled = true;
          submit.textContent = 'Retry confirmation';
          feedback.textContent = 'The booking hasn’t been confirmed here yet. Retry to check the same appointment.';
        }
      } finally { fields.disabled = false; }
    });
    let busy = false;
    let ready = false;

    function showTimes() {
      if (!ready) return;
      const times = slots.filter(slot => Date.parse(slot) > Date.now() &&
        (!date.value || dateKey.format(new Date(slot)) === date.value) &&
        (!period.value || (Number(hour.format(new Date(slot))) < 12) === (period.value === 'morning')));
      status.textContent = times.length ? terms.service + ' · ' + terms.durationMinutes + ' minutes · ' + times.length + (times.length === 1 ? ' opening' : ' openings') :
        'No available times match these filters in the next seven days.';
      function list(items) {
        const element = document.createElement('ul');
        for (const slot of items) {
          const row = document.createElement('li');
          row.textContent = clock.format(new Date(slot));
          if (canBook) {
            const button = channelButton('Book this time', () => choose(slot), true);
            button.setAttribute('aria-label', 'Book ' + row.textContent + ' Philippine time');
            row.append(' ', button);
          }
          element.append(row);
        }
        return element;
      }
      results.replaceChildren();
      if (times.length) results.append(list(times.slice(0, 3)));
      if (times.length > 3) {
        const more = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Show ' + (times.length - 3) + ' more times';
        more.append(summary, list(times.slice(3)));
        results.append(more);
      }
    }

    async function loadTimes() {
      if (busy || booking) return;
      refresh.disabled = busy = true;
      ready = false;
      results.replaceChildren();
      status.textContent = 'Checking available times…';
      const today = dateKey.format(Date.now());
      const lastDay = dateKey.format(Date.now() + 6 * 86400000);
      date.min = today;
      date.max = lastDay;
      if (date.value && (date.value < today || date.value > lastDay)) date.value = '';
      try {
        const data = await request('/clinic/pilots/pearlsmile/calendar?' + new URLSearchParams({ locationId }), { cache: 'no-store' });
        if (!current()) return;
        slots = data.slots;
        terms = { service:data.service, durationMinutes:data.durationMinutes, source:data.source };
        panel.querySelector('[data-time-source]').textContent = (data.source === 'eden' ? 'Eden Calendar' :
          'Google test calendar') + ' · Philippine time';
        canBook = data.staffBookingAvailable === true;
        ready = true;
        showTimes();
      } catch (error) {
        if (panel.isConnected) status.textContent = 'Couldn’t check available times. Use Refresh times to try again.';
      } finally { refresh.disabled = busy = false; }
    }

    date.addEventListener('change', showTimes);
    period.addEventListener('change', showTimes);
    refresh.addEventListener('click', loadTimes);
    panel.addEventListener('toggle', () => { if (panel.open) void loadTimes(); });
    scope.after(panel);
  }

  function clinicDateTimeValue(instant, timeZone) {
    if (!instant || !Number.isFinite(Date.parse(instant))) return '';
    const parts = new Intl.DateTimeFormat('en-GB-u-ca-iso8601-nu-latn', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(instant));
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return values.year + '-' + values.month + '-' + values.day + 'T' + values.hour + ':' + values.minute;
  }

  function requestedAppointmentValue(requestedTime) {
    if (typeof requestedTime !== 'string') return '';
    const text = requestedTime.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?: at |T| )(.+)$/i.exec(text);
    let year, month, day, weekday, time;
    if (iso) {
      [year, month, day] = iso.slice(1, 4).map(Number);
      time = iso[4];
    } else {
      const written = /^(?:(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),? )?(?:([A-Za-z]+) (\d{1,2})|(\d{1,2}) ([A-Za-z]+)),? (\d{4}) at (.+)$/i.exec(text);
      if (!written) return '';
      const [, dayName, firstMonth, firstDay, secondDay, secondMonth, yearNumber, clock] = written;
      const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
      const monthName = (firstMonth || secondMonth).toLowerCase();
      month = months.findIndex(name => name === monthName || name.slice(0, 3) === monthName) + 1;
      if (!month) return '';
      year = Number(yearNumber);
      day = Number(firstDay || secondDay);
      weekday = dayName;
      time = clock;
    }

    const meridiem = /^(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*([AP])\.?M\.?$/i.exec(time);
    const military = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(time);
    let hours, minutes;
    if (meridiem) {
      hours = Number(meridiem[1]) % 12 + (meridiem[3].toUpperCase() === 'P' ? 12 : 0);
      minutes = Number(meridiem[2] || 0);
    } else if (military) {
      [hours, minutes] = military.slice(1).map(Number);
    } else if (time.toLowerCase() === 'noon') {
      hours = 12;
      minutes = 0;
    } else {
      return '';
    }
    const value = new Date(Date.UTC(year, month - 1, day, hours, minutes));
    if (value.getUTCFullYear() !== year || value.getUTCMonth() + 1 !== month ||
        value.getUTCDate() !== day || value.getUTCHours() !== hours || value.getUTCMinutes() !== minutes) return '';
    if (weekday && weekday.toLowerCase() !== value.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase()) return '';
    return value.toISOString().slice(0, 16);
  }

  function closeManualBooking() {
    manualBooking = undefined;
    addBookingForm.hidden = true;
    addBookingForm.reset();
    for (const field of addBookingForm.elements) field.disabled = false;
    addBookingForm.querySelector('button[type="submit"]').textContent = 'Book appointment';
    addBookingFeedback.hidden = true;
    addBookingButton.setAttribute('aria-expanded', 'false');
  }

  addBookingButton.addEventListener('click', () => {
    if (manualBooking) {
      if (!manualBooking.saving) addBookingForm.elements.patientName.focus();
      return;
    }
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    if (!accountId || !locationId) return;
    const timeZone = clinicTimeZone(locationId);
    manualBooking = { accountId, locationId, timeZone, id: crypto.randomUUID() };
    addBookingResult.hidden = true;
    setManualVisitTime();
    byId('clinic-add-booking-zone').textContent = 'Appointment time is in ' + timeZone + '.';
    addBookingForm.hidden = false;
    addBookingButton.setAttribute('aria-expanded', 'true');
    addBookingForm.elements.patientName.focus();
  });

  function setManualVisitTime() {
    const walkin = addBookingForm.elements.entryType.value === 'walkin';
    const { appointment, bookingDate, bookingHour, bookingMinute } = addBookingForm.elements;
    const localNow = clinicDateTimeValue(new Date().toISOString(), manualBooking.timeZone);
    byId('clinic-scheduled-booking-time').hidden = walkin;
    byId('clinic-walkin-booking-time').hidden = !walkin;
    appointment.disabled = !walkin;
    bookingDate.disabled = walkin;
    if (walkin) {
      appointment.max = localNow;
      appointment.value = localNow;
      bookingHour.disabled = bookingMinute.disabled = true;
    } else {
      updateManualBookingClock();
    }
    addBookingForm.querySelector('button[type="submit"]').textContent = walkin ? 'Record walk-in' : 'Book appointment';
  }

  function updateManualBookingClock() {
    if (!manualBooking || manualBooking.saving || addBookingForm.elements.entryType.value === 'walkin') return;
    const { bookingDate, bookingHour, bookingMinute } = addBookingForm.elements;
    const [today, now] = clinicDateTimeValue(new Date().toISOString(),manualBooking.timeZone).split('T');
    const [hour, minute] = now.split(':').map(Number);
    const pastMinute = bookingDate.value === today ? hour * 60 + minute : -1;
    bookingDate.min = today;
    const validDate = Boolean(bookingDate.value && bookingDate.value >= today);
    const pad = value => String(value).padStart(2,'0');
    const minutes = Array.from({length:12},(_,step)=>step * 5);
    const hours = Array.from({length:24},(_,value)=>value);
    function setOptions(control, prompt, values) {
      const selected = control.value;
      const options = values.map(pad);
      control.replaceChildren(new Option(prompt,''),...options.map(value=>new Option(value,value)));
      control.value = options.includes(selected) ? selected : '';
      control.disabled = !values.length;
    }
    setOptions(bookingHour,'Choose hour',validDate ? hours.filter(value=>value * 60 + 55 > pastMinute) : []);
    setOptions(bookingMinute,'Choose minute',bookingHour.value === '' ? [] :
      minutes.filter(value=>Number(bookingHour.value) * 60 + value > pastMinute));
  }
  addBookingForm.elements.entryType.addEventListener('change',setManualVisitTime);
  addBookingForm.elements.bookingDate.addEventListener('change',updateManualBookingClock);
  addBookingForm.elements.bookingHour.addEventListener('change',updateManualBookingClock);

  addBookingClose.addEventListener('click', () => {
    closeManualBooking();
    addBookingButton.focus();
  });

  addBookingForm.addEventListener('submit', async event => {
    event.preventDefault();
    const booking = manualBooking;
    if (!booking || booking.saving) return;
    if (booking.accountId !== byId('clinic-account').value || booking.locationId !== byId('clinic-location').value) {
      closeManualBooking();
      return;
    }
    const { patientName, service, appointment, bookingDate, bookingHour, bookingMinute } = addBookingForm.elements;
    const walkin = addBookingForm.elements.entryType.value === 'walkin';
    const bookingTime = walkin ? appointment.value :
      bookingDate.value && bookingHour.value && bookingMinute.value
        ? bookingDate.value + 'T' + bookingHour.value + ':' + bookingMinute.value : '';
    if (!bookingTime) {
      addBookingFeedback.textContent = 'Choose a date and time for this visit.';
      addBookingFeedback.hidden = false;
      return;
    }
    const payload = {
      p_account_id: booking.accountId, p_location_id: booking.locationId, p_submission_id: booking.id,
      p_patient_name: patientName.value.trim(), p_service: service.value.trim(), p_local_time: bookingTime
    };
    const fields = [...addBookingForm.elements];
    const save = addBookingForm.querySelector('button[type="submit"]');
    booking.saving = true;
    fields.forEach(field => { field.disabled = true; });
    save.textContent = 'Booking…';
    addBookingFeedback.hidden = true;
    let saved = false;
    try {
      const {data:eventKey,error} = walkin ? await state.client.rpc('record_clinic_walkin',{
        p_location:booking.locationId,p_submission:booking.id,p_name:patientName.value.trim(),p_service:service.value.trim(),
        p_local_time:bookingTime,p_currency:state.visitCurrency || ClinicRescue.defaultCurrency(booking.timeZone) || 'PHP'
      }) : await state.client.rpc('create_manual_clinic_booking',payload);
      if (manualBooking !== booking) return;
      if (error) {
        addBookingFeedback.textContent = error.code === '23505'
          ? 'That time is unavailable. Check Eden Calendar or choose another time.'
          : ['22023', '23514'].includes(error.code) ? error.message : 'Could not save the booking. Try again.';
        addBookingFeedback.hidden = false;
        return;
      }
      saved = true;
      closeManualBooking();
      if (walkin) {
        addBookingResult.textContent = 'Walk-in recorded. You can add the amount collected or link an Eden request.';
        addBookingResult.hidden = false;
      } else announceBooking();
      inboxFilter = 'booked';
      await refreshActivity();
      if (workspaceView === 'daily' && !openBookedActivity(eventKey)) addBookingButton.focus();
    } catch {
      if (saved) {
        addBookingResult.textContent = 'Appointment booked. Refresh Daily Action to see it.';
        addBookingResult.hidden = false;
      } else if (manualBooking === booking) {
        addBookingFeedback.textContent = 'Could not verify the booking. Retry this form to check.';
        addBookingFeedback.hidden = false;
      }
    } finally {
      if (manualBooking === booking) {
        fields.forEach(field => { field.disabled = false; });
        booking.saving = false;
        save.textContent = walkin ? 'Record walk-in' : 'Book appointment';
        appointment.disabled = !walkin;
        bookingDate.disabled = bookingHour.disabled = bookingMinute.disabled = walkin;
        if (!walkin) updateManualBookingClock();
      }
    }
  });

  function showAppointmentEditor(event, controls, opener, action, latest, linkedRequestKey, rescheduleRequest) {
    const form = document.createElement('form');
    form.className = 'clinic-appointment-editor';
    const help = document.createElement('p');
    const cancelling = action === 'cancelled';
    let input, duration, timeZone;
    if (cancelling) {
      const slot = latest?.appointment_at && new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium', timeStyle: 'short', timeZone: clinicTimeZone(event.location_id)
      }).format(new Date(latest.appointment_at));
      const service = event.details?.service || 'appointment';
      help.textContent = 'Cancel this ' + service + (slot ? ' on ' + slot : '') +
        '? This frees the time in Eden Calendar.';
    } else {
      timeZone = clinicTimeZone(event.location_id);
      const locationName = state.locations.find(location => location.id === event.location_id)?.name;
      const label = document.createElement('label');
      label.textContent = 'Appointment date and time';
      input = document.createElement('input');
      input.type = 'datetime-local';
      input.required = true;
      const previousTime = action === 'restored' ? latest?.previous_appointment_at : latest?.appointment_at;
      const requested = (action === 'booked' || rescheduleRequest) &&
        requestedAppointmentValue((rescheduleRequest || event).details?.requestedTime);
      const future = requested && requested >= clinicDateTimeValue(new Date(Date.now() + 60000).toISOString(), timeZone);
      input.value = future ? requested : clinicDateTimeValue(previousTime, timeZone);
      label.append(input);
      const durationLabel = document.createElement('label');
      durationLabel.textContent = 'Duration in minutes';
      duration = document.createElement('input');
      duration.type = 'number';
      duration.min = '5';
      duration.max = '480';
      duration.required = true;
      const priorDuration = Number(event.details?.appointmentDurationMinutes);
      if (priorDuration) duration.value = String(priorDuration);
      durationLabel.append(duration);
      form.append(label, durationLabel);
      help.textContent = 'Enter the agreed time in ' + (locationName ? locationName + ' time' : 'the clinic’s time zone') +
        ' (' + timeZone + ').';
      if (rescheduleRequest) {
        help.textContent = future ? 'The requested time is prefilled. Saving moves the booking in Eden Calendar. You can then message the patient.' :
          'The requested time has passed. Agree a new time with the patient before saving.';
      } else if (future) help.textContent = 'Prefilled from the request. ' + help.textContent;
      if (action === 'restored') {
        help.textContent = 'Check that the appointment time is still available. ' + help.textContent;
      }
    }
    let acceptInquiry;
    if (action === 'booked' && event.kind === 'inquiry.followup_needed') {
      const label = document.createElement('label');
      label.className = 'clinic-appointment-consent';
      acceptInquiry = document.createElement('input');
      acceptInquiry.type = 'checkbox';
      acceptInquiry.required = true;
      label.append(acceptInquiry, ' The patient agreed to this service, date and time.');
      form.append(label);
    }
    const errorLine = document.createElement('p');
    errorLine.className = 'clinic-appointment-error';
    errorLine.setAttribute('role', 'alert');
    errorLine.hidden = true;
    const checkAppointmentTime = () => {
      if (!input) return true;
      input.min = clinicDateTimeValue(new Date(Date.now() + 60000).toISOString(), timeZone);
      const pastTime = input.value && input.value < input.min;
      if (pastTime) errorLine.textContent = 'Choose an appointment time in the future.';
      errorLine.hidden = !pastTime;
      return !pastTime;
    };
    if (input) {
      input.addEventListener('input', checkAppointmentTime);
      checkAppointmentTime();
    }
    const group = document.createElement('div');
    group.className = 'clinic-appointment-actions';
    const save = document.createElement('button');
    save.type = 'submit';
    const saveLabel = {
      booked: 'Book appointment', rescheduled: 'Save new time',
      cancelled: 'Yes, cancel booking', restored: 'Confirm restoration'
    }[action];
    save.textContent = saveLabel;
    const progress = document.createElement('p');
    progress.className = 'clinic-appointment-progress';
    progress.setAttribute('role', 'status');
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'clinic-secondary';
    back.textContent = cancelling ? 'Keep booking' : 'Close';
    group.append(save, back);
    form.append(help, errorLine, group, progress);

    const rowButtons = [...controls.querySelectorAll('button')];
    rowButtons.forEach(button => { button.disabled = true; });
    back.addEventListener('click', () => {
      form.remove();
      rowButtons.forEach(button => { button.disabled = false; });
      opener.focus();
    });
    form.addEventListener('submit', async submission => {
      submission.preventDefault();
      if (save.disabled || !checkAppointmentTime()) return;
      save.disabled = back.disabled = true;
      if (input) input.disabled = true;
      errorLine.hidden = true;
      save.textContent = action === 'booked' ? 'Booking…' : cancelling ? 'Cancelling…' : 'Saving…';
      progress.textContent = cancelling ? 'Cancelling the appointment…' : 'Saving the appointment…';
      const generation = state.generation;
      let saved = false;
      try {
        const { error } = await state.client.rpc('save_clinic_calendar_appointment', {
          p_account_id: event.account_id, p_location_id: event.location_id, p_event_key: event.event_key,
          p_action: action, p_prior_action_at: action === 'booked' ? null : latest.created_at,
          p_local_time: input?.value || null, p_minutes: duration ? Number(duration.value) : null,
          p_accept_inquiry: acceptInquiry?.checked === true
        });
        if (generation !== state.generation) return;
        if (error?.code === '23505') {
          errorLine.textContent = 'This time may be taken or the booking has changed. Check Eden Calendar and try again.';
          errorLine.hidden = false;
          return;
        }
        if (error) {
          errorLine.textContent = ['22023','23514'].includes(error.code) ? error.message : 'Could not save the booking. Try again.';
          errorLine.hidden = false;
          return;
        }
        saved = true;
        progress.textContent = 'Saved. Updating Daily Action…';
        const followups = await getFollowups(event.account_id, event.location_id);
        const booked = followups.find(row => row.event_key === event.event_key && row.recorded_action === 'booked');
        if (action === 'booked' && booked && messengerBookingConfirmationAvailable &&
            event.channel === 'facebook_messenger' && event.details?.demo !== true) {
          progress.textContent = 'Booked. Sending Messenger confirmation…';
          await bookingConfirmationRequest(event, booked.created_at, 'send').catch(() => null);
        }
        if (generation !== state.generation) return;
        loadedGeneration = ++state.generation;
        state.followups = new Map(followups.map(row => [row.event_key, row]));
        if (action === 'booked') inboxFilter = 'booked';
        renderDailyInbox();
        renderTodayAppointments(event.location_id);
        if (action === 'booked') announceBooking();
        else status({
          rescheduled: 'Appointment time updated.',
          cancelled: 'Booking cancelled.', restored: 'Booking restored.'
        }[action], 'success');
        const confirmation = event.channel === 'facebook_messenger' && (action === 'rescheduled' ? 'reschedule' : true);
        if (workspaceView !== 'daily' ||
            (linkedRequestKey && openBookedActivity(linkedRequestKey, cancelling ? false : confirmation, 'all')) ||
            (!cancelling && openBookedActivity(event.event_key, confirmation))) return;
        inboxFilters.find(button => button.dataset.filter === inboxFilter)?.focus();
      } catch {
        errorLine.textContent = saved ? 'The change was saved. Refresh Daily Action to see it.' :
          'Could not verify the change. Refresh Daily Action to check the appointment.';
        errorLine.hidden = false;
      } finally {
        progress.textContent = '';
        save.textContent = saved ? 'Saved' : saveLabel;
        save.disabled = saved;
        back.disabled = false;
        if (input) input.disabled = saved;
      }
    });
    controls.append(form);
    (input || back).focus();
  }

  function openTeammateInvite() {
    switchWorkspaceView('settings', true);
    const invite = byId('clinic-team-invite');
    const details = invite.querySelector('details');
    details.open = true;
    details.querySelector('input').focus({ preventScroll: true });
    invite.scrollIntoView({ block: 'nearest' });
  }

  function assignmentOptions(latest) {
    const userId = state.session?.user?.id;
    const assigned = latest?.action === 'claimed';
    const currentAssignee = assigned ? latest.actor_user_id : userId;
    const options = [...clinicTeam].filter(([id]) => id !== currentAssignee && id !== userId);
    if (assigned && userId && userId !== currentAssignee) options.unshift([userId, 'Me']);
    if (assigned) options.push(['unassigned', 'Unassigned']);
    return options;
  }

  function showAssignmentEditor(event, latest, controls, opener) {
    const form = document.createElement('form');
    form.className = 'clinic-appointment-editor clinic-assignment-editor';
    const label = document.createElement('label');
    label.textContent = 'Assign this inquiry to';
    const select = document.createElement('select');
    select.required = true;
    select.add(new Option('Choose an assignee', ''));
    const options = assignmentOptions(latest);
    for (const [id, name] of options) {
      const duplicate = options.some(([other, label]) => other !== id && label === name);
      select.add(new Option(duplicate ? name + ' · ' + id.slice(-6) : name, id));
    }
    label.append(select);
    const errorLine = document.createElement('p');
    errorLine.className = 'clinic-appointment-error';
    errorLine.setAttribute('role', 'alert');
    errorLine.hidden = true;
    const group = document.createElement('div');
    group.className = 'clinic-appointment-actions';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = 'Save assignment';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'clinic-secondary';
    back.textContent = 'Close';
    group.append(save, back);
    form.append(label, errorLine, group);

    const rowButtons = [...controls.querySelectorAll('button')];
    rowButtons.forEach(button => { button.disabled = true; });
    back.addEventListener('click', () => {
      form.remove();
      rowButtons.forEach(button => { button.disabled = false; });
      opener.focus();
    });
    form.addEventListener('submit', async submission => {
      submission.preventDefault();
      const assignee = select.value;
      const unassign = assignee === 'unassigned';
      if (save.disabled || !options.some(([id]) => id === assignee)) return;
      select.disabled = save.disabled = back.disabled = true;
      errorLine.hidden = true;
      const generation = state.generation;
      try {
        const { error } = await state.client.from('clinic_followup_actions').insert({
          account_id: event.account_id, location_id: event.location_id, event_key: event.event_key,
          actor_user_id: state.session.user.id, action: unassign ? 'reopened' : 'claimed',
          assigned_user_id: unassign ? null : assignee, prior_action_at: latest?.created_at || null
        });
        if (generation !== state.generation) return;
        if (error?.code === '23505') {
          await refreshActivity();
          status('This inquiry changed. Review the current assignment before trying again.', 'error');
        } else if (error) {
          errorLine.textContent = error.code === '42501' ?
            'Assignment requires an owner or admin and an active teammate.' : 'Could not save the assignment. Try again.';
          errorLine.hidden = false;
          return;
        } else {
          await refreshActivity();
          status(unassign ? 'Inquiry returned to Needs attention.' : 'Inquiry assigned.', 'success');
        }
        inboxFilters.find(button => button.dataset.filter === inboxFilter)?.focus();
      } catch {
        errorLine.textContent = 'Could not refresh assignments. Refresh the workspace before trying again.';
        errorLine.hidden = false;
      } finally {
        select.disabled = save.disabled = back.disabled = false;
      }
    });
    controls.append(form);
    select.focus();
  }

  async function updateFollowup(event, action, controls) {
    const buttons = [...controls.querySelectorAll('button')];
    const generation = state.generation;
    buttons.forEach(button => { button.disabled = true; });
    controls.querySelector('.clinic-followup-feedback')?.remove();
    let saved = false;
    try {
      await request('/clinic/followups', { method: 'POST', body: JSON.stringify({
        accountId: event.account_id,
        locationId: event.location_id,
        eventKey: event.event_key, action
      }) });
      saved = true;
      if (state.generation !== generation) return;
      await refreshActivity(true);
      if (state.generation !== generation || workspaceView !== 'daily') return;
      status({
        claimed: 'Inquiry moved to Assigned to me.',
        handled: 'Follow-up marked handled.',
        reopened: 'Inquiry available for follow-up.'
      }[action], 'success');
    } catch (error) {
      if (state.generation !== generation) return;
      if (error.status === 409) await refreshActivity(true).catch(() => {});
      if (!controls.isConnected) return;
      const feedback = document.createElement('p');
      feedback.className = 'clinic-followup-feedback';
      feedback.setAttribute('role', 'alert');
      feedback.textContent = saved ? 'Saved. Refresh Daily Action to see the change.' :
        error.status === 409 ? 'This inquiry changed. Review its current assignment.' :
          'Couldn’t save that action. Try again.';
      controls.append(feedback);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  async function reviewCommentReply(event, opener) {
    const generation = state.generation;
    const path = '/clinic/comment-replies';
    const target = { accountId: event.account_id, locationId: event.location_id, eventKey: event.event_key };
    opener.disabled = true;
    try {
      const review = await request(path + '?' + new URLSearchParams(target));
      if (generation !== state.generation || byId('clinic-comment-review')) return;
      const dialog = document.createElement('dialog');
      dialog.id = 'clinic-comment-review';
      dialog.className = 'clinic-panel';
      dialog.setAttribute('aria-labelledby', 'clinic-comment-review-title');
      dialog.style.width = 'min(36rem, 90vw)';
      dialog.style.overflowWrap = 'anywhere';
      const title = document.createElement('h2');
      title.id = 'clinic-comment-review-title';
      title.textContent = 'Review public Facebook reply';
      const original = document.createElement('blockquote');
      original.textContent = review.message;
      const form = document.createElement('form');
      form.className = 'clinic-form';
      const label = document.createElement('label');
      label.textContent = 'Public reply';
      const reply = document.createElement('textarea');
      reply.value = event.details.publicDraft;
      reply.rows = 4;
      reply.maxLength = 500;
      reply.required = true;
      label.append(reply);
      const help = document.createElement('p');
      help.textContent = 'This will post as the clinic’s Facebook Page. Keep personal details private and leave the tracking code in the reply to track bookings.';
      const actions = document.createElement('div');
      actions.className = 'clinic-toolbar';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'clinic-secondary';
      cancel.textContent = 'Cancel';
      const publish = document.createElement('button');
      publish.type = 'submit';
      publish.textContent = 'Publish on Facebook';
      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('cancel', e => { if (publish.disabled) e.preventDefault(); });
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (publish.disabled || !reply.value.trim()) return;
        publish.disabled = cancel.disabled = reply.disabled = true;
        let message, kind;
        try {
          const result = await request(path, { method: 'POST', body: JSON.stringify({
            ...target, version: review.version, message: reply.value.trim()
          }) });
          kind = result.status === 'published' ? 'success' : 'error';
          message = kind === 'success' ? 'Reply published on Facebook.' :
            'Facebook did not confirm publication. Open the comment to check before replying again.';
        } catch (error) {
          message = error.message;
          kind = 'error';
        }
        dialog.close();
        if (generation === state.generation) {
          await refreshActivity().catch(() => {});
          status(message, kind);
        }
      });
      actions.append(cancel, publish);
      form.append(label, help, actions);
      dialog.append(title, original, form);
      document.body.append(dialog);
      dialog.showModal();
      reply.focus();
    } catch (error) {
      if (generation === state.generation) status(error.message, 'error');
    } finally {
      opener.disabled = false;
    }
  }

  function renderCommentPilot(inbox) {
    const postId = inbox.find(event => /^\d{5,30}_\d{5,30}$/.test(event.details?.commentPilotPostId || ''))
      ?.details.commentPilotPostId;
    commentPilotPanel.hidden = !postId;
    commentPilotPanel.replaceChildren();
    if (!postId) return;

    const [pageId, storyId] = postId.split('_');
    const events = inbox.filter(event => event.details?.commentPilotPostId === postId);
    const drafts = events.filter(event => event.kind === 'comment.draft');
    const published = drafts.filter(event => event.status === 'published');
    const canPublish = commentPilotPublishAvailable && canManageClinic;
    const messages = events.filter(event => event.kind === 'comment.messenger_started');
    const bookings = events.filter(event => event.kind === 'booking.requested');
    const confirmed = bookings.filter(event => state.followups.get(event.event_key)?.action === 'booked');
    const title = document.createElement('h3');
    title.textContent = 'Facebook comment pilot';
    const totals = document.createElement('p');
    totals.textContent = `Drafts ${drafts.length} · Published ${published.length} · Tagged Messenger conversations ${messages.length} · Booking requests ${bookings.length} · Confirmed ${confirmed.length}`;
    const help = document.createElement('p');
    help.textContent = 'Counts cover the latest 100 inbox items for this location. ' + (canPublish ?
      'Review and edit each draft before publishing as the clinic’s Page.' :
      'Review the original comment, then copy and post any reply you approve in Facebook.');
    commentPilotPanel.append(title, totals, help);

    for (const event of drafts) {
      const { commentId, publicDraft } = event.details;
      if (!/^\d{5,30}(?:_\d{5,30})?$/.test(commentId || '') || typeof publicDraft !== 'string') continue;
      const url = new URL('https://www.facebook.com/permalink.php');
      url.search = new URLSearchParams({ id: pageId, story_fbid: storyId, comment_id: commentId.split('_').at(-1) });
      const card = document.createElement('article');
      card.className = 'clinic-event';
      const draft = document.createElement('p');
      draft.textContent = event.details.approvedReply || publicDraft;
      const link = document.createElement('a');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open comment in Facebook';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'clinic-secondary';
      copy.textContent = 'Copy draft';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(publicDraft);
          copy.textContent = 'Draft copied';
        } catch {
          copy.textContent = 'Select and copy the draft text';
        }
      });
      const actions = document.createElement('div');
      actions.className = 'clinic-toolbar';
      actions.append(link);
      if (event.status === 'staff_review' && canPublish) {
        const review = document.createElement('button');
        review.type = 'button';
        review.className = 'clinic-secondary';
        review.textContent = 'Review and publish';
        review.addEventListener('click', () => reviewCommentReply(event, review));
        actions.append(review);
      } else if (event.status === 'staff_review') {
        actions.append(copy);
      } else {
        const result = document.createElement('small');
        result.textContent = event.status === 'published' ? 'Published on Facebook' :
          'Publication unconfirmed. Check the comment on Facebook before replying again.';
        actions.append(result);
      }
      card.append(draft, actions);
      commentPilotPanel.append(card);
    }
  }

  async function getFollowups(accountId, locationId) {
    const { data, error } = await state.client.from('clinic_followup_states')
      .select('event_key,action,recorded_action,actor_user_id,created_at,appointment_at,previous_appointment_at')
      .eq('account_id', accountId).eq('location_id', locationId);
    if (error) throw Error('Could not load booking activity. Please refresh.');
    return data;
  }

  function refreshActivity(quiet = false, options) {
    if (quiet) return loadActivity(true, state.generation, options);
    const generation = ++state.generation;
    return workspaceLoad(generation, () => loadActivity(false, generation));
  }

  async function loadActivity(quiet, generation, { allowOutsideDaily = false } = {}) {
    if (!quiet) {
      commentPilotPanel.hidden = true;
      clearOwnerOverview();
    }
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    if (!quiet) renderWorkspaceIdentity(accountId, locationId);
    if (!accountId || !locationId) {
      byId('clinic-overview-revenue').textContent = 'No clinic location is available.';
      return;
    }
    if (quiet) void refreshSupportAlerts(locationId, generation);
    const activityQuery = '?accountId=' + encodeURIComponent(accountId) + '&locationId=' + encodeURIComponent(locationId);
    const [bookings, inbox, followups, connections, team, currency] = await timedRead(Promise.all([
      request('/clinic/bookings' + activityQuery), request('/clinic/inbox' + activityQuery + '&limit=100'),
      getFollowups(accountId, locationId),
      quiet ? null : request('/clinic/connections' + activityQuery),
      quiet ? null : state.client.rpc('list_clinic_team', { p_account_id: accountId })
        .then(({ data, error }) => error ? null : data || [], () => null),
      quiet ? null : state.client.rpc('clinic_visit_currency', {p_location: locationId})
        .then(({data,error}) => error ? '' : data, () => '')
    ]));
    if (generation !== state.generation) return;
    const keys = [...new Set([...inbox, ...bookings].map(item => item.event_key).filter(key => key && followups.some(f => f.event_key === key && f.action === 'booked')))];
    const visitPages = await timedRead(Promise.all(Array.from({length:Math.ceil(keys.length / 25)}, (_, i) =>
      state.client.from('clinic_visit_completions').select('event_key,eden_event_key,amount_minor,currency,revision,receipt_ref,appointment_at,completed_at')
        .eq('location_id',locationId).in('event_key',keys.slice(i*25,i*25+25)))));
    if (generation !== state.generation || (quiet && !allowOutsideDaily && !canRefreshInbox())) return;
    visitRecordsAvailable = visitPages.every(page => !page.error);
    const visits = visitPages.flatMap(page => page.data || []);
    const date = new Date().toLocaleDateString('en-CA', { timeZone: clinicTimeZone(locationId) });
    const now = Date.now();
    const reminderWindow = 48 * 60 * 60 * 1000;
    const dueAppointments = followups.filter(item => {
      const startsAt = Date.parse(item.appointment_at);
      return item.action === 'booked' && startsAt > now && startsAt <= now + reminderWindow;
    }).map(item => item.event_key);
    const feedbackReady = visits.filter(visit => {
      const elapsed = now - Date.parse(visit.completed_at);
      return elapsed >= 2 * 3600000 && elapsed <= 7 * 86400000;
    }).map(visit => visit.event_key);
    const signature = JSON.stringify([accountId, locationId, date, inbox, bookings, followups, visits,
      visitRecordsAvailable, dueAppointments, feedbackReady,
      followups.map(item => Math.sign(Date.parse(item.appointment_at) - now - 86400000)),
      followups.filter(f => f.appointment_at && Date.parse(f.appointment_at) <= now).length]);
    if (quiet && inboxSignature === signature) return;
    state.followups = new Map(followups.map(row => [row.event_key, row]));
    clinicVisits = new Map(visits.map(visit => [visit.event_key, visit]));
    const priorTestKey = latestMessengerSetupTest(guideInbox, selectedMessengerGuide())?.event_key;
    guideInbox = inbox;
    if (!quiet) {
      const timezone = clinicTimeZone(locationId);
      state.visitCurrency = currency;
      if (operationsAvailable && isClinicOwner && workspaceViews.ownerSupport.dataset.location !== locationId) {
        workspaceViews.ownerSupport.dataset.location = locationId;
        const panel = ClinicOperations.owner(state.client,locationId,facts=>{
          if (byId('clinic-location').value!==locationId) return;
          clinicFactsRequest=undefined;
          const messenger=selectedMessengerGuide();
          if (messenger) {
            messenger.facts=facts;
            renderChannels();
            renderMessengerGuide({resetFacts:true});
          }
        }, target => {
          if (target === 'staff_alert') {
            switchWorkspaceView('settings',true);
            focusProfileControl(alertEmailInput);
          } else {
            switchWorkspaceView('profile',true);
            byId('clinic-profile-'+target)?.click();
          }
        });
        panel.addEventListener('eden-support-reviewed', () => void refreshSupportAlerts());
        workspaceViews.ownerSupport.replaceChildren(panel);
      } else if (!operationsAvailable || !isClinicOwner) {
        delete workspaceViews.ownerSupport.dataset.location;
        workspaceViews.ownerSupport.replaceChildren();
      }
      void refreshSupportAlerts(locationId, generation);
      const openVisitReview = ClinicRescue.reviewQueue({
        client:state.client,locationId,timezone,currency:()=>state.visitCurrency,candidates:()=>dailyEvents,refresh:()=>refreshActivity()
      });
      ClinicRescue.attributionReviews({client:state.client,locationId,timezone});
      const clinicName = state.locations.find(l=>l.id===locationId)?.name || '';
      const openReportHere = openRequestedReport && canManageClinic &&
        (!query.has('location') || query.get('location')===locationId);
      openRequestedReport = false;
      ClinicRescue.reports({client:state.client,locationId,clinicName,manager:canManageClinic,owner:isClinicOwner,operationsAvailable,email:state.session?.user.email,
        timezone,onCurrencySaved:currency=>{
          if (byId('clinic-location').value===locationId) state.visitCurrency = currency;
        },reportId:openReportHere && query.get('location')===locationId ? query.get('report') : null,
        openReview:(from,through)=>{
          switchWorkspaceView('daily',true);
          openVisitReview(from,through);
        }});
      publishedWebsite = false;
      publishedWebsiteUrl = null;
      state.connections = connections;
      if (canManageClinic) {
        overviewLocation = {accountId,locationId};
        const reportLink = byId('clinic-overview-open-report');
        workspaceViews.links.overview.href = '/clinic/?' + new URLSearchParams({view:'overview',account:accountId,location:locationId});
        workspaceViews.links.revenue.href = '/clinic/?' + new URLSearchParams({view:'revenue',account:accountId,location:locationId});
        reportLink.href = workspaceViews.links.revenue.href;
        reportLink.hidden = false;
      }
      switchWorkspaceView(openReportHere ? 'revenue' : workspaceView);
      clinicTeamAvailable = team !== null;
      clinicTeam = new Map((team || []).map(row => [row.user_id, row.display_name]));
      pearlPilotLink.hidden = locationId !== 'b865c71a-e9f1-4b09-acb5-0b5043ab4307';
      pearlCalendarPilotLink.hidden = !window.edenClinicPreview ||
        !state.locations.some(location => location.id === locationId && location.name === 'Test Location');
      pearlPatientPilot.hidden = pearlCalendarPilotLink.hidden;
      if (pearlPatientPilot.hidden) {
        pearlPatientLinkField.hidden = true;
        pearlPatientLinkField.value = '';
        pearlPatientLinkStatus.textContent = '';
      }
      renderChannels();
      renderCommentPilot(inbox);
      if (!window.edenClinicPreview) {
        void checkWebsitePublication(accountId, locationId, generation);
      }
    }
    renderDailyWork(inbox, bookings, locationId);
    const testChanged = priorTestKey !== latestMessengerSetupTest(guideInbox, selectedMessengerGuide())?.event_key;
    if (quiet && testChanged) renderChannels(channelSteps.filter(step => step.channel === 'facebook_messenger'));
    if (!quiet || testChanged) renderMessengerGuide();
    inboxSignature = signature;
    loadedGeneration = generation;
    if (!quiet) status('Workspace loaded for ' + state.locations.find(row => row.id === locationId)?.name + '.', 'success', true);
  }

  function showAlertEmailStatus(message = '', kind = 'info') {
    if (!alertEmailStatus) {
      if (message) status(message, kind);
      return;
    }
    alertEmailStatus.className = message ? 'clinic-status' : '';
    alertEmailStatus.dataset.kind = kind;
    alertEmailStatus.textContent = message;
  }

  function loadAlertEmail() {
    if (!alertEmailForm) return;
    const location = state.locations.find(row => row.id === byId('clinic-location').value);
    alertEmailForm.hidden = !staffEmailAvailable || !canManageClinic || !location;
    const note = byId('clinic-settings-alert-note');
    note.hidden = !canManageClinic || !alertEmailForm.hidden;
    byId('clinic-settings-alerts').hidden = !canManageClinic;
    alertEmailInput.value = location?.alert_email || '';
    showAlertEmailStatus();
  }

  alertEmailInput?.addEventListener('input', () => showAlertEmailStatus());
  alertEmailForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const alertEmail = alertEmailInput.value.trim() || null;
    const button = alertEmailForm.querySelector('button');
    if (button.disabled) return;
    const isCurrentLocation = () => byId('clinic-account').value === accountId &&
      byId('clinic-location').value === locationId;
    button.disabled = true;
    alertEmailInput.disabled = true;
    button.textContent = 'Saving…';
    showAlertEmailStatus('Saving staff alert email…');
    try {
      const { data, error } = await state.client.from('clinic_locations')
        .update({ alert_email: alertEmail }).eq('account_id', accountId).eq('id', locationId)
        .select('id,alert_email').maybeSingle();
      if (error || !data) throw Error('Could not save the staff alert email. Check the address and your workspace access.');
      const location = state.locations.find(row => row.id === data.id);
      if (location) location.alert_email = data.alert_email;
      if (isCurrentLocation()) {
        showAlertEmailStatus(alertEmail ? 'Staff alert email saved.' : 'Staff email alerts turned off for this location.', 'success');
      }
    } catch (error) {
      if (isCurrentLocation()) showAlertEmailStatus(error.message, 'error');
    } finally {
      button.textContent = 'Save email';
      button.disabled = false;
      alertEmailInput.disabled = false;
    }
  });

  function canRefreshInbox() {
    return state.session && !document.hidden && !daily.hidden &&
      loadedGeneration === state.generation && !document.querySelector('.clinic-appointment-editor:not([hidden])');
  }

  async function pollInbox() {
    if (backgroundRefresh || !canRefreshInbox()) return;
    if (workspaceView!=='daily' && Date.now()-lastInboxPoll<30000) return;
    lastInboxPoll = Date.now();
    backgroundRefresh = true;
    try {
      await refreshActivity(true);
    } catch { /* The next refresh will retry without interrupting staff. */ }
    finally { backgroundRefresh = false; }
  }

  window.setInterval(pollInbox, 12000);
  window.addEventListener('focus', pollInbox);
  document.addEventListener('visibilitychange', pollInbox);

  async function checkWebsitePublication(accountId, locationId, generation) {
    try {
      const {data} = await state.client.auth.getSession();
      if (!data?.session || generation !== state.generation) return;
      const response = await fetch(setupOrigin + '/api/assistants/workspace-status', {
        method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({accountId,locationId})
      });
      if (!response.ok) return;
      const publication = await response.json();
      if (publication.published !== true) return;
      if (generation !== state.generation || accountId !== byId('clinic-account').value ||
          locationId !== byId('clinic-location').value) return;
      publishedWebsite = true;
      const address = new URL(typeof publication.publicUrl === 'string' ? publication.publicUrl : '/',setupOrigin);
      if (['https://clinicnet.live',setupOrigin].includes(address.origin) && !address.username && !address.password &&
          !address.hash && !address.search && /^\/clinic\/[a-z][a-z0-9-]{2,48}\/$/.test(address.pathname)) {
        publishedWebsiteUrl = address.href;
      }
      renderChannels(channelSteps.filter(step => step.channel === 'website_chat'));
    } catch { /* Keep the saved inbox status when publication cannot be verified. */ }
  }

  async function openWebsiteSetup(button) {
    const feedback = (message, kind) => channelFeedback('website_chat',message,kind);
    const userId = state.session?.user?.id;
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const current = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    if (!userId || !canManageClinic || !accountId || !locationId) {
      feedback('Sign in as an owner or admin and choose a clinic location.','error');
      return;
    }
    button.disabled = true;
    feedback('Opening the AI receptionist editor…');
    try {
      const {data:auth, error} = await state.client.auth.getSession();
      if (error || !auth?.session?.access_token || auth.session.user?.id !== userId) {
        throw Error('Your session has expired. Sign in to Workspace again.');
      }
      if (!current()) return;
      const response = await fetch(setupOrigin + '/api/assistants/workspace-link', {
        method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(20000),
        headers:{Authorization:'Bearer '+auth.session.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({accountId,locationId})
      });
      const data = await response.json().catch(()=>null);
      if (response.status===503) throw Error('The AI receptionist editor is temporarily unavailable. Try again in a moment. If it keeps happening, contact Eden Support.');
      if (!response.ok) throw Error(data?.error || 'The setup service did not respond. Try again.');
      const destination = new URL(data?.url || '',setupOrigin);
      if (destination.origin!==setupOrigin || destination.pathname!=='/assistant-setup/' ||
          destination.username || destination.password || destination.search!=='?workspace=1' ||
          !/^#workspace=[a-f0-9]{48}$/.test(destination.hash)) {
        throw Error('The private setup link could not be verified. Try again.');
      }
      if (current()) {
        feedback('Taking you to the AI receptionist editor…');
        window.location.assign(destination.href);
      }
    } catch (error) {
      if (current()) feedback(
        error.name==='TimeoutError'?'Setup took too long to open. Try again.':
          error instanceof TypeError?'Could not reach private setup. Try again.':error.message,'error');
    } finally { button.disabled = false; }
  }

  async function requestConnection(channel, button) {
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const isCurrentLocation = () => state.session && accountId===byId('clinic-account').value &&
      locationId===byId('clinic-location').value;
    button.disabled = true;
    channelFeedback(channel,'Saving your setup request…');
    try {
      await request('/clinic/connections',{method:'POST',body:JSON.stringify({accountId,locationId,channel})});
      if (!isCurrentLocation()) return;
      await refreshActivity();
      if (isCurrentLocation()) channelFeedback(channel,channel==='ai_phone'
        ?'Phone setup started. Check here for your forwarding number.'
        :channel==='website_chat' ? 'Request saved. Follow the website steps above.' : 'Request saved for this location.','success');
    } catch (error) {
      if (isCurrentLocation()) channelFeedback(channel,error.message,'error');
    } finally { button.disabled = false; }
  }

  async function checkWebsiteInbox(button) {
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const userId = state.session?.user?.id;
    if (!userId || !accountId || !locationId) return;
    const current = () => state.session?.user?.id === userId &&
      accountId === byId('clinic-account').value && locationId === byId('clinic-location').value;
    button.disabled = true;
    channelFeedback('website_chat','Checking the website inbox…');
    try {
      await refreshActivity();
      if (!current()) return;
      const connected = state.connections.some(row=>row.channel==='website_chat' && row.status==='connected');
      channelFeedback('website_chat',connected ? 'Website requests are reaching Daily Action.' :
        window.edenClinicPreview ? 'No test message in staging. Messages from your live receptionist arrive in the live Workspace.' :
        'No test message yet. Send a message using the form’s question option, then check again.',
        connected ? 'success' : 'info');
      if (document.activeElement === document.body) {
        const next = byId('clinic-website-check-inbox');
        if (next) next.focus();
        else {
          const feedback = channelSteps.find(step=>step.channel==='website_chat').feedback;
          feedback.tabIndex = -1;
          feedback.focus();
        }
      }
    } catch {
      if (current()) channelFeedback('website_chat','Could not check the website inbox. Try again.','error');
    } finally { button.disabled = false; }
  }

  async function checkPhoneSetup(button) {
    const accountId = byId('clinic-account').value;
    const locationId = byId('clinic-location').value;
    const current = () => state.session && accountId===byId('clinic-account').value &&
      locationId===byId('clinic-location').value;
    const checkingTest = button.textContent === 'Check test call';
    button.disabled = true;
    channelFeedback('ai_phone','Checking phone setup…');
    try {
      await refreshActivity();
      if (!current()) return;
      const phone = state.connections.find(row=>row.channel==='ai_phone');
      if (phone?.status==='connected') channelFeedback('ai_phone','Call received. The line is connected.','success');
      else if (phone?.status==='verifying' && phone.forwarding_number)
        channelFeedback('ai_phone',checkingTest?'No completed test call yet. Give it a moment after hanging up, then check again.':'Your forwarding number is ready. Follow the test steps above.');
      else if (phone?.status==='action_required' || phone?.status==='disconnected')
        channelFeedback('ai_phone','This phone connection needs attention.','error');
      else channelFeedback('ai_phone','Your forwarding number is still pending.');
    } catch (error) {
      if (current()) channelFeedback('ai_phone',error.message,'error');
    } finally { button.disabled = false; }
  }

  async function checkMessenger(button, setup) {
    button.disabled = true;
    try {
      await refreshActivity();
      const connected = state.connections.some(row => row.channel === 'facebook_messenger' && row.status === 'connected');
      const message = setup?.calendarTest
        ? connected ? 'Messenger connected. After you confirm a test booking, check Daily Action.'
          : 'Waiting for a Messenger reply. Send “Start a new test booking” to the connected Facebook Page.'
        : connected ? 'Messenger connected. Check Needs attention for the test inquiry.'
          : 'Waiting for a test inquiry and a reply. Try sending “I’d like to book a consultation next Tuesday afternoon.”';
      status(message, connected ? 'success' : 'info');
    } catch (error) { status(error.message, 'error'); }
    finally { button.disabled = false; }
  }

  async function finishGoogleCalendar() {
    const response = googleReturn;
    googleReturn = null;
    let saved;
    try {
      saved = JSON.parse(sessionStorage.getItem(googleStorageKey));
      sessionStorage.removeItem(googleStorageKey);
    } catch {}
    if (!saved || saved.state !== response.state || saved.userId !== state.session?.user?.id) {
      return 'Google sign-in expired. Start again from booking setup.';
    }
    initialSelection = { accountId:saved.accountId, locationId:saved.locationId, channel:'facebook_messenger' };
    if (!response.code) return 'Google access was not granted. You can try again from booking setup.';
    try {
      const result = await request('/clinic/pilots/calendar/google/finish', {
        method:'POST', body:JSON.stringify({ locationId:saved.locationId, ...response })
      });
      googleSelection = { ...result, userId:saved.userId, locationId:saved.locationId };
    } catch {
      return 'Couldn’t verify Google Calendar access. Try again from booking setup.';
    }
  }

  function googleCalendarChooser(accountId, locationId) {
    const path = '/clinic/pilots/calendar/google';
    const userId = state.session?.user?.id;
    const panel = document.createElement('div');
    panel.hidden = true;
    const statusLine = document.createElement('p');
    statusLine.setAttribute('role', 'status');
    const actions = document.createElement('div');
    actions.className = 'clinic-appointment-actions';
    panel.append(statusLine, actions);
    const current = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    const post = (action, fields = {}) => request(path + '/' + action, {
      method:'POST', body:JSON.stringify({ locationId, ...fields })
    });
    function show(calendar) {
      panel.hidden = false;
      statusLine.textContent = calendar
        ? 'Google Calendar verified · ' + calendar.name + (calendar.timeZone ? ' · ' + calendar.timeZone : '') +
          '. Active booking schedule is shown in Booking settings.'
        : 'Connect a Google Calendar to verify access.';
      const connect = channelButton(calendar ? 'Choose a different Google Calendar' : 'Connect Google Calendar', async button => {
        button.disabled = true;
        try {
          const result = await post('start');
          if (!current()) return;
          sessionStorage.setItem(googleStorageKey, JSON.stringify({state:result.state, accountId, locationId, userId}));
          location.assign(result.url);
        } catch {
          if (current()) statusLine.textContent = 'Couldn’t start Google sign-in. Try again.';
        } finally { button.disabled = false; }
      }, true);
      actions.replaceChildren(connect);
    }
    const pending = googleSelection?.locationId === locationId && googleSelection.userId === userId && googleSelection;
    if (pending && pending.calendars.length) {
      panel.hidden = false;
      statusLine.textContent = 'Choose the Google Calendar your clinic uses for appointments.';
      const label = document.createElement('label');
      const select = document.createElement('select');
      label.append('Clinic calendar ', select);
      const prompt = document.createElement('option');
      prompt.value = '';
      prompt.textContent = 'Choose a calendar';
      select.append(prompt);
      for (const calendar of pending.calendars) {
        const option = document.createElement('option');
        option.value = calendar.id;
        option.textContent = calendar.name + (calendar.timeZone ? ' · ' + calendar.timeZone : '');
        select.append(option);
      }
      const save = channelButton('Verify calendar', async button => {
        if (!select.value || !current()) return;
        button.disabled = select.disabled = true;
        try {
          const calendar = await post('select', { selection:pending.selection, calendarId:select.value });
          if (googleSelection === pending) googleSelection = null;
          if (current()) show(calendar);
        } catch {
          statusLine.textContent = 'Couldn’t verify that calendar. Check your access or reconnect Google.';
        } finally { button.disabled = select.disabled = false; }
      });
      actions.append(label, save, channelButton('Reconnect Google', () => {
        if (googleSelection === pending) googleSelection = null;
        show(null);
        actions.querySelector('button').focus();
      }, true));
    } else if (pending) {
      show(null);
      statusLine.textContent = 'No writable calendars were found for this Google account. Connect an account that can edit the clinic calendar.';
    } else {
      void request(path + '?' + new URLSearchParams({locationId})).then(result => {
        if (current() && result.enabled) show(result.calendar);
      }).catch(() => {});
    }
    return panel;
  }

  function bookingSetup({ accountId, locationId, clinicName, pageUrl }, facebookApproved) {
    const guide = document.createElement('section');
    guide.className = 'clinic-booking-guide';
    guide.innerHTML = `<h3>Set up automatic booking</h3>
      <p>Try a fictional appointment before using this setup with patients.</p>
      <ol class="clinic-booking-steps">
        <li><h4>Review your Page and calendar</h4><p data-booking-page></p><p data-booking-calendar></p></li>
        <li><h4>Decide what Eden can book</h4><div data-booking-settings></div></li>
        <li><h4>Try a booking in Messenger</h4><p data-booking-instructions></p>
          <div class="clinic-appointment-actions" data-booking-actions></div>
          <div role="status" data-booking-result></div>
        </li>
      </ol>`;
    const field = name => guide.querySelector('[data-booking-' + name + ']');
    const calendarLabel = field('calendar');
    const actions = field('actions');
    const receipt = field('result');
    const query = new URLSearchParams({ accountId, locationId });
    const testKey = 'eden-booking-test:' + accountId + ':' + locationId;
    const clock = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila'
    });
    field('page').textContent = (clinicName || 'Your Facebook Page') +
      (facebookApproved ? ' · Facebook access approved' : ' · Connect Facebook above');
    calendarLabel.textContent = 'Open Booking settings to see the assigned test calendar and preview its availability.';
    field('calendar').after(googleCalendarChooser(accountId, locationId));
    field('settings').append(bookingSettingsPanel(locationId, name => {
      calendarLabel.textContent = name + ' · Philippine time';
    }, clock));
    if (!facebookApproved || !pageUrl) {
      field('instructions').textContent = 'Approve Facebook access to start this test.';
      return guide;
    }
    field('instructions').textContent = 'Open Messenger and send “Start a new test booking”. Choose a day and time, then reply Yes when Eden asks you to confirm.';
    const open = document.createElement('a');
    open.href = pageUrl;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.textContent = 'Open Messenger test';
    let startedAt = Number(sessionStorage.getItem(testKey));
    open.addEventListener('click', () => {
      startedAt = Date.now();
      sessionStorage.setItem(testKey, String(startedAt));
      receipt.textContent = 'After Messenger confirms, come back and click Check test booking.';
    });
    const check = channelButton('Check test booking', async button => {
      if (!startedAt) {
        receipt.textContent = 'Use Open Messenger test to start a new test first.';
        return;
      }
      button.disabled = true;
      receipt.textContent = 'Checking for your test booking…';
      try {
        const events = await request('/clinic/inbox?' + query + '&limit=100', { cache: 'no-store' });
        const booking = events.find(event => event.location_id === locationId &&
          event.channel === 'facebook_messenger' && event.kind === 'booking.updated' &&
          event.status === 'CONFIRMED' && event.details?.demo === true &&
          (event.details.calendarEventId || event.details.nativeCalendar) && Number.isFinite(Date.parse(event.details.appointmentAt)) &&
          Date.parse(event.occurred_at) >= startedAt);
        if (!booking) {
          receipt.textContent = 'Waiting for a confirmed test booking. Reply Yes in Messenger, then check again.';
          return;
        }
        const title = document.createElement('p');
        title.textContent = 'Test booking confirmed · ' + clock.format(new Date(booking.details.appointmentAt)) + ' (Philippine time)';
        const checks = document.createElement('ul');
        for (const label of [booking.details.nativeCalendar ? 'Appointment saved in Eden Calendar' :
          'Google Calendar accepted the appointment', 'Booking recorded in Daily Action']) {
          const item = document.createElement('li');
          item.textContent = label;
          checks.append(item);
        }
        const daily = channelButton('Open booked appointments', () => openInboxFilter('booked'), true);
        receipt.replaceChildren(title, checks, daily);
      } catch (error) { receipt.textContent = error.message; }
      finally { button.disabled = false; }
    }, true);
    const testUrl = new URL('/pearlsmile-cebu/', location.origin);
    testUrl.search = new URLSearchParams({ 'calendar-pilot': '1', locationId });
    testUrl.hash = 'pearlsmile-reception-chat-2026';
    const websiteTest = document.createElement('a');
    websiteTest.href = testUrl.href;
    websiteTest.target = '_blank';
    websiteTest.rel = 'noopener noreferrer';
    websiteTest.textContent = 'Open website booking test';
    actions.append(open, check, websiteTest);
    return guide;
  }

  function bookingSettingsPanel(locationId, showCalendar, clock) {
    const panel = document.createElement('details');
    panel.className = 'clinic-booking-settings';
    panel.innerHTML = `<summary>Booking settings</summary>
      <form class="clinic-form">
        <fieldset disabled>
          <label>Service<input name="service" maxlength="80" required></label>
          <fieldset class="clinic-booking-days"><legend>Booking days</legend>
            ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day,i)=>
              '<label><input type="checkbox" name="weekdays" value="'+i+'">'+day+'</label>').join('')}
          </fieldset>
          <div class="clinic-booking-fields">
            <label>Opens<input type="time" name="opensAt" required></label>
            <label>Closes<input type="time" name="closesAt" required></label>
            <label>Break starts (optional)<input type="time" name="breakStartsAt"></label>
            <label>Break ends (optional)<input type="time" name="breakEndsAt"></label>
            <label>Duration (minutes)<input type="number" name="durationMinutes" min="15" max="180" required></label>
            <label>Minimum notice (minutes)<input type="number" name="minimumNoticeMinutes" min="0" max="1440" required></label>
          </div>
          <button type="submit">Save booking settings</button>
        </fieldset>
        <p role="status"></p>
      </form>
      <div class="clinic-booking-availability" role="status"></div>`;
    const form = panel.querySelector('form');
    const fields = form.querySelector('fieldset');
    const feedback = form.querySelector('[role="status"]');
    const availability = panel.querySelector('.clinic-booking-availability');
    const query = new URLSearchParams({ locationId });
    async function previewTimes() {
      availability.textContent = 'Checking the next available times…';
      try {
        const { slots } = await request('/clinic/pilots/pearlsmile/calendar?' + query);
        if (!slots.length) {
          availability.textContent = 'No bookable times in the next seven days. Review your booking settings and calendar.';
          return;
        }
        const label = document.createElement('p');
        label.textContent = 'Next available times · Philippine time';
        const list = document.createElement('ul');
        for (const slot of slots.slice(0, 3)) {
          const time = document.createElement('li');
          time.textContent = clock.format(new Date(slot));
          list.append(time);
        }
        availability.replaceChildren(label, list);
      } catch {
        availability.textContent = 'Couldn’t check Google Calendar. Reopen Booking settings to try again.';
      }
    }
    const schedule = document.createElement('div');
    schedule.hidden = true;
    form.before(schedule);

    function showSchedule(source) {
      schedule.replaceChildren();
      schedule.hidden = false;
      const description = document.createElement('p');
      description.textContent = source === 'eden' ? 'Active schedule · Eden Calendar. Use Daily Action to manage appointments and blocks.' :
        'Active schedule · Assigned Google test calendar.';
      schedule.append(description);
      if (source === 'eden') return;
      const prompt = document.createElement('details');
      const title = document.createElement('summary');
      title.textContent = 'Use Eden Calendar instead';
      const note = document.createElement('p');
      note.textContent = 'This switches this staging location to Eden Calendar for staff, Messenger, and website bookings. Existing Google bookings won’t move over. Add any appointments and blocks you want Eden to respect before switching. This pilot switches in one direction.';
      const activate = channelButton('Confirm switch to Eden Calendar', async button => {
        button.disabled = true;
        try {
          await request('/clinic/pilots/calendar/use-eden', {
            method:'POST', body:JSON.stringify({ locationId, acknowledgeExistingBookings:true })
          });
          showCalendar('Eden Calendar');
          showSchedule('eden');
          await previewTimes();
        } catch (error) {
          feedback.textContent = error.status === 409
            ? 'A Google reservation still needs to finish. Check the pending booking before switching.'
            : 'Couldn’t switch schedules. Try again.';
        } finally { button.disabled = false; }
      }, true);
      prompt.append(title, note, activate);
      schedule.append(prompt);
    }

    let loaded = false;
    let loading = false;
    panel.addEventListener('toggle', async () => {
      if (!panel.open || loading || (fields.disabled && loaded)) return;
      loading = true;
      if (loaded) {
        try { await previewTimes(); } finally { loading = false; }
        return;
      }
      feedback.textContent = 'Loading booking settings…';
      try {
        const { rules, calendarName, source, canChooseEden } = await request('/clinic/pilots/calendar/settings?' + query);
        showCalendar(calendarName);
        if (canChooseEden) showSchedule(source);
        for (const [name,value] of Object.entries(rules)) {
          if (name === 'weekdays') {
            for (const input of form.querySelectorAll('[name="weekdays"]')) input.checked = value.includes(Number(input.value));
          } else if (form.elements[name]) form.elements[name].value = value;
        }
        loaded = true;
        feedback.textContent = '';
        await previewTimes();
        fields.disabled = false;
      } catch (error) { feedback.textContent = error.message; }
      finally { loading = false; }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const values = new FormData(form);
      const rules = Object.fromEntries(values);
      rules.weekdays = values.getAll('weekdays').map(Number);
      rules.durationMinutes = Number(rules.durationMinutes);
      rules.minimumNoticeMinutes = Number(rules.minimumNoticeMinutes);
      fields.disabled = true;
      feedback.textContent = 'Saving booking settings…';
      try {
        await request('/clinic/pilots/calendar/settings', { method: 'PUT', body: JSON.stringify({ locationId, rules }) });
        feedback.textContent = 'Booking settings saved.';
        await previewTimes();
      } catch (error) { feedback.textContent = error.message; }
      finally { fields.disabled = false; }
    });
    return panel;
  }

  async function startMessenger(button, { accountId, locationId }) {
    button.disabled = true;
    try {
      const result = await request('/clinic/messenger/start', {
        method: 'POST', body: JSON.stringify({ accountId, locationId })
      });
      if (!state.session || byId('clinic-account').value !== accountId || byId('clinic-location').value !== locationId) {
        button.disabled = false;
        return;
      }
      if (result.status === 'verifying' || result.status === 'connected') {
        await refreshActivity();
        if (state.session && byId('clinic-account').value === accountId && byId('clinic-location').value === locationId) {
          channelFeedback('facebook_messenger', result.status === 'connected' ? 'Messenger is connected.' :
            'Page verified. Send a private test message to finish connecting.', 'success');
        }
        button.disabled = false;
        return;
      }
      const url = new URL(result.url);
      if (url.origin !== 'https://www.facebook.com') throw Error('Facebook sign-in link is unavailable.');
      sessionStorage.setItem(messengerStorageKey, JSON.stringify({ state: result.state, accountId, locationId }));
      location.assign(url.href);
    } catch (error) {
      if (selectedMessengerGuide()?.locationId === locationId) messengerGuideStatus(error.message, 'error');
      else status(error.message, 'error');
      button.disabled = false;
    }
  }

  async function finishMessenger() {
    if (!messengerReturn) return;
    const { state: returnedState, code } = messengerReturn;
    messengerReturn = null;
    const saved = sessionStorage.getItem(messengerStorageKey);
    sessionStorage.removeItem(messengerStorageKey);
    const expected = saved?.startsWith('{') ? JSON.parse(saved) : { ...legacyMessengerConnect, state: saved };
    if (!expected.accountId || !expected.locationId || expected.state !== returnedState) {
      throw Error('Messenger sign-in expired. Return to the Facebook connection step to try again.');
    }
    const { accountId, locationId } = expected;
    const userId = state.session.user.id;
    let result;
    try {
      if (!code) throw Error('Messenger authorization was cancelled. You can connect again when ready.');
      result = await request('/clinic/messenger/finish', {
        method: 'POST', body: JSON.stringify({ accountId, locationId, code, state: returnedState })
      });
    } catch (error) {
      if (state.session?.user?.id !== userId) return;
      await refreshAccounts(accountId, locationId);
      if (state.session?.user?.id !== userId) return;
      focusSetupChannel({ accountId, locationId, channel: 'facebook_messenger' });
      if (!selectedMessengerGuide()?.selfService) throw error;
      messengerGuideStatus(error.message, 'error');
      byId('clinic-messenger-connect').focus();
      return;
    }
    if (state.session?.user?.id !== userId) return;
    if (result.status === 'choose_page') {
      messengerPageChoice = { accountId, locationId, userId,
        choiceId: result.choiceId, pages: result.pages };
      await refreshAccounts(accountId, locationId);
      if (state.session?.user?.id !== userId) return;
      focusSetupChannel({ accountId, locationId, channel:'facebook_messenger' });
      focusMessengerNextAction(selectedMessengerGuide());
      return;
    }
    await refreshAccounts(accountId, locationId);
    byId('clinic-location').value = locationId;
    loadAlertEmail();
    await refreshActivity();
    const calendarTest = messengerSetups.some(setup => setup.locationId === locationId && setup.calendarTest);
    status(result.status === 'connected' ? 'Messenger reconnected.' :
      'Facebook approved. Send a private test message to confirm delivery.', 'success');
    if (calendarTest || !guide.hidden) {
      switchWorkspaceView('setup');
      channelSteps.find(step=>step.channel==='facebook_messenger').panel.open = true;
      if (!calendarTest) byId('clinic-messenger-test-help').focus();
    }
  }

  function focusSetupChannel(selection) {
    if (!channels.has(selection?.channel) ||
        (selection.accountId && byId('clinic-account').value !== selection.accountId) ||
        (selection.locationId && byId('clinic-location').value !== selection.locationId)) return;
    if (byId('clinic-location').value) {
      switchWorkspaceView('setup');
      channelSteps.find(step=>step.channel===selection.channel)?.link.click();
    }
  }

  async function acceptWorkspaceInvite() {
    if (!/^[a-f0-9]{64}$/.test(pendingInvite || '')) return null;
    if (!acceptingInvite) {
      const token = pendingInvite;
      const userId = state.session.user.id;
      acceptingInvite = (async () => {
        const {data, error} = await state.client.rpc('accept_clinic_workspace_invite', {p_token:token});
        if (state.session?.user?.id !== userId) return null;
        if (error) {
          throw Object.assign(Error(error.message || 'Could not open the clinic invitation.'), {
            inviteRejected: error.code === '22023'
          });
        }
        pendingInvite = null;
        sessionStorage.removeItem(invitationKey);
        return data;
      })().finally(() => { acceptingInvite = null; });
    }
    return acceptingInvite;
  }

  byId('clinic-invite-form').onsubmit = async event => {
    event.preventDefault();
    if (!isClinicOwner) return;
    const form = event.target, button = form.querySelector('button'), note = byId('clinic-invite-status');
    if (button.disabled) return;
    const accountId = byId('clinic-account').value, locationId = byId('clinic-location').value;
    const userId = state.session?.user?.id;
    const current = () => state.session?.user?.id === userId &&
      byId('clinic-account').value === accountId && byId('clinic-location').value === locationId;
    const fields = new FormData(form);
    button.disabled = true;
    show('clinic-invite-link', false);
    byId('clinic-invite-url').value = '';
    note.textContent = 'Creating invitation…';
    try {
      const {data, error} = await state.client.rpc('create_clinic_workspace_invite', {
        p_account_id: accountId, p_location_id: locationId, p_email: fields.get('email'),
        // The invitation RPC still requires a legacy setup channel. Accepted invites open Daily Action.
        p_role: fields.get('role'), p_channel: 'website_chat'
      });
      if (error) throw Error(error.message || 'Could not create the invitation.');
      if (!/^[a-f0-9]{64}$/.test(data || '')) throw Error('The invitation could not be verified.');
      if (current()) {
        byId('clinic-invite-url').value = location.origin + '/clinic/#clinic-invite=' + data;
        show('clinic-invite-link', true);
        note.textContent = 'Send the link to the address entered above. Your teammate should use that address to sign in to Workspace.';
      }
    } catch (error) {
      if (current()) note.textContent = error.message;
    } finally { button.disabled = false; }
  };

  byId('clinic-invite-copy').onclick = async () => {
    const input = byId('clinic-invite-url');
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      byId('clinic-invite-status').textContent = 'Invitation link copied.';
    } catch {
      input.focus();
      input.select();
    }
  };

  const signInForm = byId('clinic-signin-form');
  const codeForm = byId('clinic-code-form');
  const emailInput = byId('clinic-email');
  const codeInput = byId('clinic-code');
  const sendButton = signInForm.querySelector('button');
  const verifyButton = codeForm.querySelector('button');

  const setSignInBusy = busy => {
    sendButton.disabled = busy;
    verifyButton.disabled = busy;
  };

  async function authenticated(session) {
    if (session?.user?.id !== state.session?.user?.id) {
      welcomeReviews.clear();
      welcomeAccount = undefined;
      welcomeOpenedFor = undefined;
      if (welcome.open) welcome.close();
      byId('clinic-create-form').reset();
      byId('clinic-create-form').elements.clinicName.readOnly = false;
      byId('clinic-welcome-status').textContent = '';
    }
    state.session = session;
    renderWorkspaceIdentity();
    operationsAvailable = false;
    workspaceViews.operatorPanel.hidden = true;
    workspaceViews.operatorPanel.replaceChildren();
    workspaceViews.ownerSupport.replaceChildren();
    delete workspaceViews.ownerSupport.dataset.location;
    clearOwnerOverview();
    clearRevenueView();
    daily.hidden = true;
    show('clinic-create', false);
    renderWorkspaceHero(Boolean(session));
    if (session) codeForm.reset();
    show('clinic-signin', !session);
    show('clinic-authenticated', Boolean(session));
    document.body.classList.toggle('clinic-workspace-signed-in', Boolean(session));
    if (!session && alertAudio?.state==='running') void alertAudio.suspend().catch(()=>{});
    if (!session) {
      const sound = byId('clinic-alert-sound');
      sound.setAttribute('aria-pressed','false');
      sound.textContent = 'Enable alert sound';
    }
    byId('clinic-settings-identity').textContent = session ? 'Signed in as ' + (session.user?.email || 'clinic member') : '';
    clearWorkspaceAlerts();
    if (!session) {
      ++state.generation;
      workspaceLoadFailed = false;
      rejectedAccessToken = undefined;
      state.accounts = [];
      state.locations = [];
      show('clinic-dashboard', false);
      inboxSignature = undefined;
      publishedWebsite = false;
      publishedWebsiteUrl = null;
      guide.hidden = true;
      hideChannelSetup();
      guideLocation = null;
      setupTest = null;
      show('clinic-team-invite', false);
      status(pendingInvite ? 'Sign in with the work email that received the invitation.' : 'Sign in to create or open your workspace.');
      return;
    }
    status('Opening your clinic…');
    byId('clinic-identity').textContent = 'Signed in as ' + (session.user?.email || 'clinic member');
    try {
      const googleError = googleReturn && await finishGoogleCalendar();
      if (messengerReturn) await finishMessenger();
      else {
        const invitation = await acceptWorkspaceInvite();
        if (state.session?.user?.id !== session.user?.id) return;
        const selection = invitation || initialSelection;
        await refreshAccounts(invitation?.accountId || testReturn?.accountId || selection?.accountId,
          invitation?.locationId || testReturn?.locationId || selection?.locationId);
        if (state.session?.user?.id !== session.user?.id) return;
        const staffDefault = state.locations.length > 0 && !canManageClinic && !query.has('view') &&
          !selection?.channel && !testReturn;
        if (invitation || staffDefault) openDailyWork();
        else if (['overview','profile','settings'].includes(requestedView) && !selection?.channel && !testReturn) {
          switchWorkspaceView(requestedView,!canManageClinic);
        } else focusSetupChannel(selection);
        if (state.locations.length) initialSelection = null;
        if (googleError) status(googleError, 'error');
        if (!invitation && testReturn && setupTest?.testId === testReturn.testId && !guide.hidden) {
          switchWorkspaceView('setup');
          channelSteps.find(step=>step.channel==='facebook_messenger').panel.open = true;
          const setup = selectedMessengerGuide();
          const next = setup?.selfService && messengerOnboardingStep(setup) === 4
            ? 'clinic-messenger-activate' : 'clinic-messenger-test-help';
          byId(next).focus();
          await checkSetupReply();
        }
      }
    } catch (error) {
      if (state.session?.user?.id !== session.user?.id) return;
      if (error.inviteRejected) {
        if (!state.accounts.length) await refreshAccounts().catch(() => {});
        showInviteAccountError(session.user?.email);
      } else if (!workspaceLoadFailed) status(error.message, 'error');
    }
  }

  function showInviteAccountError(email) {
    const account = email || 'your current Workspace account';
    status('This invitation couldn’t be accepted while you’re signed in as ' + account +
      '. Switch accounts and sign in with the address the clinic owner entered. If that address still gets this message, request a fresh invitation.', 'error');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'clinic-invite-switch';
    button.textContent = 'Switch account';
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        const { error } = await state.client.auth.signOut({ scope: 'local' });
        if (error) throw error;
        clearOwnerSetup();
        emailInput.value = '';
        codeForm.reset();
        await authenticated(null);
        emailInput.focus();
      } catch (error) {
        status(error.message || 'Could not switch accounts. Please try signing out.', 'error');
      } finally {
        button.disabled = false;
      }
    });
    byId('clinic-status').append(button);
  }

  signInForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (sendButton.disabled) return;
    const email = emailInput.value.trim();
    setSignInBusy(true);
    try {
      const { error } = await state.client.auth.signInWithOtp({ email,
        options: { emailRedirectTo: location.origin + '/clinic/' + (testReturn ? location.search : '') } });
      if (error) throw error;
      codeForm.reset();
      status('Sign-in email sent to ' + email + '. Enter the code below.', 'success');
      codeInput.focus();
    } catch (error) {
      status(error.code === 'over_email_send_rate_limit' || /email rate limit/i.test(error.message)
        ? 'The sign-in email limit has been reached. Use an unused sign-in link or try again later.'
        : error.message, 'error');
    }
    finally { setSignInBusy(false); }
  });

  let verifyingSignInCode = false;
  codeForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (verifyButton.disabled || !emailInput.reportValidity()) return;
    setSignInBusy(true);
    verifyingSignInCode = true;
    show('clinic-opening-workspace', true);
    try {
      const { data, error } = await state.client.auth.verifyOtp({
        email: emailInput.value.trim(), token: codeInput.value, type: 'email'
      });
      if (error) throw error;
      if (!data.session) throw Error('Sign-in could not be completed. Request a new email and try again.');
      if (data.session.access_token !== state.session?.access_token) await authenticated(data.session);
    } catch (error) {
      status(error.code === 'otp_expired' ? 'This code is invalid or expired. Try again or request a new email.' : error.message, 'error');
    } finally {
      verifyingSignInCode = false;
      show('clinic-opening-workspace', false);
      setSignInBusy(false);
    }
  });
  function openClinicWelcome() {
    if (welcome.open || byId('clinic-create').hidden) return;
    const form = byId('clinic-create-form');
    for (const field of [form.elements.websiteUrl, form.elements.mapsUrl]) {
      field.closest('label').hidden = field.disabled = !clinicFactReviewAvailable;
    }
    welcome.showModal();
    form.elements.clinicName.focus();
  }

  const welcomeForm = byId('clinic-create-form');
  const welcomeButton = welcomeForm.querySelector('[type="submit"]');
  const welcomeClose = byId('clinic-welcome-close');
  const welcomeStatus = byId('clinic-welcome-status');
  byId('clinic-open-welcome').onclick = openClinicWelcome;
  welcomeClose.onclick = () => welcome.close();
  welcome.addEventListener('cancel', event => {
    if (welcomeButton.disabled) event.preventDefault();
  });
  welcome.addEventListener('input', event => event.target.setCustomValidity?.(''));
  welcomeForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (welcomeButton.disabled) return;
    const { clinicName, websiteUrl, mapsUrl } = welcomeForm.elements;
    const name = clinicName.value.trim();
    const website = clinicFactReviewAvailable ? clinicSourceUrl(websiteUrl.value, false) : '';
    const maps = clinicFactReviewAvailable ? clinicSourceUrl(mapsUrl.value, true) : '';
    clinicName.setCustomValidity(name.length < 2 ? 'Enter a clinic name with at least two characters.' : '');
    websiteUrl.setCustomValidity(website === null ? 'Enter a public website URL beginning with https:// or http://.' : '');
    mapsUrl.setCustomValidity(maps === null ? 'Paste the HTTPS link from Google Maps.' : '');
    if (!welcomeForm.reportValidity()) return;
    welcomeButton.disabled = welcomeClose.disabled = true;
    const user = state.session?.user?.id;
    const current = () => user && user === state.session?.user?.id;
    welcomeStatus.textContent = 'Preparing your workspace…';
    try {
      if (!welcomeAccount) {
        const accountId = await request('/clinic/onboard', { method: 'POST', body: JSON.stringify({
          accountName: name, locationName: name
        }) });
        if (!current()) return;
        welcomeAccount = { accountId };
        clinicName.readOnly = true;
      }
      const { accountId } = welcomeAccount;
      const locations = await request('/clinic/locations?accountId=' + encodeURIComponent(accountId));
      if (!current()) return;
      const locationId = locations[0]?.id;
      if (!locationId) throw Error('The new clinic location could not be loaded.');
      if ((website || maps) && !welcomeAccount.sourceRevision) {
        const { data, error } = await timedRead(state.client.rpc('workspace_clinic_fact_sources', {
          p_location: locationId, p_website_url: website, p_maps_url: maps, p_revision: 0
        }));
        if (!current()) return;
        if (error) {
          const saved = await timedRead(state.client.rpc('workspace_clinic_fact_sources', { p_location: locationId }));
          if (!current()) return;
          if (saved.error || saved.data?.websiteUrl !== website || saved.data?.mapsUrl !== maps) {
            throw Error('The workspace is ready. Try saving the links again, or clear them and continue.');
          }
          welcomeAccount.sourceRevision = saved.data.revision;
        } else welcomeAccount.sourceRevision = data.revision;
        prepareWelcomeDraft(locationId, welcomeAccount.sourceRevision);
      }
      await refreshAccounts(accountId, locationId);
      if (!current()) return;
      if (byId('clinic-location').value !== locationId) throw Error('Your workspace is ready. Try opening it again.');
      initialSelection = null;
      welcomeAccount = undefined;
      welcome.close();
      welcomeForm.reset();
      clinicName.readOnly = false;
      switchWorkspaceView('setup', true);
      const trigger = byId('clinic-connect-next-action');
      openSetupJourney(trigger, 'eden-connect-journey:' + user + ':' + locationId, [], undefined);
      status('Your workspace is ready.', 'success');
    } catch (error) {
      if (current()) welcomeStatus.textContent = error.message;
    } finally {
      welcomeButton.disabled = welcomeClose.disabled = false;
    }
  });
  byId('clinic-signout').addEventListener('click', async () => {
    closeManualBooking();
    addBookingResult.hidden = true;
    try { await state.client.auth.signOut(); clearOwnerSetup(); await authenticated(null); }
    catch (error) { status(error.message, 'error'); }
  });
  byId('clinic-account').addEventListener('change', () => {
    workspaceViews.ownerSupport.replaceChildren();
    delete workspaceViews.ownerSupport.dataset.location;
    renderWorkspaceIdentity();
    clearWorkspaceAlerts();
    clearOwnerOverview();
    clearRevenueView();
    closeManualBooking();
    addBookingResult.hidden = true;
    daily.hidden = true;
    updateHeroAction();
    commentPilotPanel.hidden = true;
    refreshLocations().catch(() => {});
  });
  byId('clinic-location').addEventListener('change', () => {
    workspaceViews.ownerSupport.replaceChildren();
    delete workspaceViews.ownerSupport.dataset.location;
    clearWorkspaceAlerts();
    clearRevenueView();
    closeManualBooking();
    addBookingResult.hidden = true;
    daily.hidden = true;
    updateHeroAction();
    guide.hidden = true;
    hideChannelSetup();
    show('clinic-invite-link', false);
    byId('clinic-invite-url').value = '';
    byId('clinic-invite-status').textContent = '';
    loadAlertEmail();
    refreshActivity().catch(() => {});
  });
  function recoverWorkspace(force = false) {
    if (reconnecting || initializing) return reconnecting || initializing;
    if (!state.session) return workspaceLoadFailed ? initializeWorkspace() : undefined;
    const user = state.session.user?.id;
    const generation = state.generation;
    const current = () => state.session?.user?.id === user && state.generation === generation;
    const refreshButton = byId('clinic-refresh');
    refreshButton.disabled = true;
    reconnecting = (async () => {
      try {
        const auth = state.client.auth;
        let {data, error} = await timedRead(auth.getSession());
        if (!current()) return;
        if (error) throw error;
        if (data.session?.user?.id === user && data.session.access_token === rejectedAccessToken) {
          ({data, error} = await timedRead(auth.refreshSession()));
          if (!current()) return;
          if (error) throw error;
        }
        const session = data.session;
        if (!session || session.user?.id !== user) {
          await authenticated(session);
          return;
        }
        state.session = session;
        rejectedAccessToken = undefined;
        if (initialSelection && workspaceLoadFailed) await authenticated(session);
        else if (force || workspaceLoadFailed) await refreshAccounts().catch(() => {});
        else if (workspaceView === 'overview') loadOwnerRevenue();
        else void pollInbox();
      } catch (error) {
        if (current()) showWorkspaceLoadError(error);
      } finally {
        refreshButton.disabled = false;
        reconnecting = undefined;
      }
    })();
    return reconnecting;
  }

  byId('clinic-refresh').addEventListener('click', () => recoverWorkspace(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const wasIdle = hiddenAt !== null && Date.now() - hiddenAt >= 60000;
    hiddenAt = null;
    if (wasIdle || workspaceLoadFailed) void recoverWorkspace();
  });
  window.addEventListener('online', () => {
    if (!document.hidden && workspaceLoadFailed) void recoverWorkspace();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) void recoverWorkspace();
  });

  function initializeWorkspace() {
    if (!initializing) initializing = loadInitialSession().finally(() => { initializing = undefined; });
    return initializing;
  }

  async function loadInitialSession() {
    try {
      const earlyConfig = window.edenClinicConfigRequest;
      delete window.edenClinicConfigRequest;
      let pendingConfig = earlyConfig;
      const session = await retryWorkspaceRead(async () => {
        const requestConfig = pendingConfig ?? fetch(API + '/clinic/public-config', {
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          ...(typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(15000) } : {})
        });
        pendingConfig = null;
        const response = await timedRead(requestConfig);
        // The head request returns null on a network failure or timeout.
        if (!response?.ok) throw Object.assign(Error('Workspace configuration is unavailable.'), {
          status: response?.status ?? 503
        });
        const config = await timedRead(response.json());
        if (!config.supabaseUrl || !config.publishableKey) throw Error('Clinic sign-in is not activated yet. Please check back soon.');
        if (!window.supabase?.createClient) throw Error('Sign-in could not load. Please refresh the page.');
        staffEmailAvailable = config.staffEmailAvailable === true;
        staffMessengerConfirmationAvailable = config.staffMessengerConfirmationAvailable === true;
        messengerBookingConfirmationAvailable = config.messengerBookingConfirmationAvailable === true;
        clinicFactReviewAvailable = config.clinicFactReviewAvailable === true;
        messengerSetupAvailable = config.messengerSetupAvailable === true;
        messengerOnboardingCheckAvailable = config.messengerOnboardingCheckAvailable === true;
        commentPilotPublishAvailable = config.commentPilotPublishAvailable === true;
        legacyMessengerConnect = config.messengerConnect;
        state.client ||= window.supabase.createClient(config.supabaseUrl, config.publishableKey);
        status('Checking your sign-in…');
        const { data, error } = await timedRead(state.client.auth.getSession());
        if (error) throw error;
        return data.session;
      });
      state.client.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_IN' && verifyingSignInCode) return;
        setTimeout(() => {
          if (session?.access_token === state.session?.access_token) return;
          if (session && state.session && session.user?.id === state.session.user?.id) {
            state.session = session;
            if (workspaceLoadFailed && !document.hidden) void recoverWorkspace();
          } else void authenticated(session);
        }, 0);
      });
      await authenticated(session);
    } catch (error) { showWorkspaceLoadError(error, () => initializeWorkspace()); }
  }

  void initializeWorkspace();
})();
