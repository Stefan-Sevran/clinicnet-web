import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {setTimeout as pause} from 'node:timers/promises';

const {JSDOM} = createRequire(import.meta.url)(process.env.EDEN_JSDOM_MODULE || 'jsdom');
const [html, rescue, workspace] = await Promise.all([
  'clinic/index.html', 'assets/clinic-rescue.js', 'assets/clinic.js'
].map(path => readFile(new URL('../' + path, import.meta.url), 'utf8')));
const account_id = '20000000-0000-4000-8000-000000000002';
const location_id = '98db12cc-4f63-4118-83a4-105432924282';
const shared = {account_id, location_id, channel:'facebook_messenger', occurred_at:'2026-12-16T04:56:00Z'};
const appointment = {...shared, event_key:'consultation', kind:'booking.requested', summary:'Messenger booking request',
  details:{service:'Skin consultation'}};
const cancellation = {...shared, event_key:'cancellation', kind:'inquiry.followup_needed', summary:'Messenger cancellation requested',
  details:{service:'Skin consultation', messengerRequestAction:'cancel', relatedRequestKey:appointment.event_key,
    requestedTime:'December 18, 2026 at 10:00 AM', pageId:'1234567890', senderId:'1987654321'}};
const stale = {...cancellation, event_key:'stale', details:{...cancellation.details, requestedTime:'December 18, 2026 at 3:00 PM'}};
const rescheduledBooking = {...appointment, event_key:'facial', details:{
  service:'Glow Reset facial', patientName:'Alex Example', appointmentDurationMinutes:30}};
const change = {...cancellation, event_key:'reschedule', details:{...cancellation.details, service:'Glow Reset facial',
  messengerRequestAction:'change_time', relatedRequestKey:rescheduledBooking.event_key,
  requestedTime:'Friday, December 18, 2026 at 2 pm', rescheduleReportedByPhone:true}};
const rescheduleState = {event_key:rescheduledBooking.event_key, action:'booked', recorded_action:'booked',
  appointment_at:'2026-12-18T07:00:00Z', created_at:'2026-12-16T04:15:00Z'};
const confirmation = {...appointment, event_key:'pending'};
const initialBookingState = {event_key:appointment.event_key, action:'booked', recorded_action:'booked',
  appointment_at:'2026-12-18T02:00:00Z', created_at:'2026-12-16T04:15:00Z'};

const dom = new JSDOM(html, {url:'https://workspace.test/clinic/?view=daily',runScripts:'outside-only'});
try {
  const {window:win} = dom;
  win.HTMLElement.prototype.scrollIntoView = function () {};
  win.Date.now = () => Date.parse('2026-12-16T05:00:00Z');
  let bookingState = initialBookingState;
  let facialState = rescheduleState;
  let conflict = true;
  const calendarWrites = [];
  const taskActions = [];
  const responses = {
    '/clinic/public-config':{supabaseUrl:'https://example.test',publishableKey:'fixture'},
    '/clinic/accounts':[{id:account_id,name:'Demo clinic'}],
    '/clinic/locations':[{id:location_id,name:'Manila fixture',timezone:'Asia/Manila'}],
    '/clinic/bookings':[], '/clinic/inbox':[cancellation, appointment, stale, confirmation, rescheduledBooking, change], '/clinic/connections':[],
    '/clinic/followups':[]
  };
  win.fetch = async (raw, options) => {
    const {pathname} = new URL(raw);
    assert.ok(Object.hasOwn(responses, pathname), pathname);
    if (pathname === '/clinic/followups' && options?.method === 'POST') taskActions.push(JSON.parse(options.body));
    return Response.json(responses[pathname]);
  };
  win.supabase = {createClient:()=>({
    auth:{getSession:async()=>({data:{session:{access_token:'fixture',user:{id:'owner',email:'owner@example.test'}}}}),onAuthStateChange(){}},
    rpc:async(name,args)=>{
      if (name === 'save_clinic_calendar_appointment') {
        calendarWrites.push(args);
        if (args.p_action === 'rescheduled') {
          if (conflict) return {error:{code:'23505'}};
          facialState = {...facialState, recorded_action:'rescheduled', appointment_at:'2026-12-18T06:00:00Z',
            previous_appointment_at:facialState.appointment_at, created_at:'2026-12-16T05:00:00Z'};
          return {data:[]};
        }
        bookingState = {...bookingState, action:'handled', recorded_action:'cancelled', appointment_at:null,
          previous_appointment_at:initialBookingState.appointment_at, created_at:'2026-12-16T05:00:00Z'};
      }
      return {data:[]};
    },
    from(table) {
      const builder = {select:()=>builder,eq:()=>builder,order:()=>builder,in:()=>builder,
        maybeSingle:async()=>({data:table==='clinic_memberships'?{role:'owner'}:null}),
        then(resolve){resolve({data:table==='clinic_followup_states'?[bookingState, facialState]:[]});}};
      return builder;
    }
  })};
  win.eval(rescue + '\n' + workspace);
  const row = key => win.document.querySelector('#clinic-inbox article[data-event-key="' + key + '"]');
  const waitFor = async predicate => {
    for (let i=0;i<80 && !predicate();i++) await pause(10);
    assert.ok(predicate(), 'Daily Action did not reach the expected state');
  };
  await waitFor(()=>row(cancellation.event_key));
  const badge = key => row(key).querySelector('.clinic-event-status');
  const action = (key, label) => [...row(key).querySelectorAll('button')].find(button=>button.textContent===label);
  assert.equal(badge(cancellation.event_key).textContent, 'Needs cancellation');
  assert.equal(badge(cancellation.event_key).dataset.status, 'attention');
  assert.equal(row(appointment.event_key), null);
  win.document.querySelector('#clinic-daily [data-filter="booked"]').click();
  assert.equal(badge(cancellation.event_key).textContent, 'Needs cancellation');
  assert.equal(row(appointment.event_key), null);
  win.document.querySelector('#clinic-daily [data-filter="all"]').click();
  assert.equal(row(appointment.event_key), null);
  assert.equal(badge(confirmation.event_key).dataset.status, 'confirmation-needed');
  assert.equal(action(stale.event_key, 'Cancel booking'), undefined);
  assert.match(row(stale.event_key).textContent, /Review the time on the original booking/);

  action(cancellation.event_key, 'Cancel booking').click();
  assert.match(row(cancellation.event_key).querySelector('form').textContent, /frees the time in Eden Calendar/);
  assert.equal(calendarWrites.length, 0);
  action(cancellation.event_key, 'Keep booking').click();
  assert.equal(calendarWrites.length, 0);
  action(cancellation.event_key, 'Cancel booking').click();
  row(cancellation.event_key).querySelector('form').dispatchEvent(new win.Event('submit', {cancelable:true}));
  await waitFor(()=>row(cancellation.event_key)?.textContent.includes('The time was released in Eden Calendar.'));
  assert.equal(calendarWrites.length, 1);
  assert.equal(calendarWrites[0].p_event_key, appointment.event_key);
  assert.equal(calendarWrites[0].p_action, 'cancelled');
  assert.equal(calendarWrites[0].p_prior_action_at, initialBookingState.created_at);
  assert.equal(row(appointment.event_key), null);
  assert.equal(row(stale.event_key), null);
  assert.equal(badge(cancellation.event_key).textContent, 'Cancelled');
  assert.equal(row(cancellation.event_key).querySelector('.clinic-cancellation-note a')?.textContent,
    'Message patient in Messenger');
  assert.equal(action(cancellation.event_key, 'Cancel booking'), undefined);
  assert.equal(action(cancellation.event_key, 'Mark handled'), undefined);
  assert.ok(action(cancellation.event_key, 'Restore booking'));
  assert.equal(taskActions.length, 0);
  win.document.querySelector('#clinic-daily [data-filter="attention"]').click();
  assert.equal(row(cancellation.event_key), null);
  assert.equal(row(appointment.event_key), null);
  assert.ok(row(confirmation.event_key));
  assert.equal(row(rescheduledBooking.event_key), null);
  assert.equal(badge(change.event_key).textContent, 'Needs rescheduling');
  assert.match(row(change.event_key).textContent, /Current appointment.*3:00.*Requested new time.*2 pm/);
  assert.match(row(change.event_key).querySelector('.clinic-inbox-detail').textContent, /Name · Alex Example/);
  assert.match(row(change.event_key).textContent, /arranged the change by phone/);
  action(change.event_key, 'Reschedule').click();
  let form = row(change.event_key).querySelector('form');
  assert.equal(form.querySelector('input[type="datetime-local"]').value, '2026-12-18T14:00');
  assert.equal(form.querySelector('input[type="number"]').value, '30');
  form.dispatchEvent(new win.Event('submit', {cancelable:true}));
  await waitFor(()=>form.textContent.includes('This time may be taken'));
  assert.equal(facialState.appointment_at, '2026-12-18T07:00:00Z');
  assert.equal(calendarWrites[1].p_event_key, rescheduledBooking.event_key);
  assert.equal(calendarWrites[1].p_prior_action_at, rescheduleState.created_at);
  conflict = false;
  form.dispatchEvent(new win.Event('submit', {cancelable:true}));
  await waitFor(()=>facialState.appointment_at === '2026-12-18T06:00:00Z');
  await waitFor(()=>row(change.event_key)?.textContent.includes('Time updated in Eden Calendar.'));
  assert.equal(badge(change.event_key).textContent, 'Rescheduled');
  assert.equal(badge(change.event_key).dataset.status, 'confirmed');
  const messageReview = row(change.event_key).querySelector('.clinic-reschedule-message');
  assert.equal(messageReview.open, true);
  assert.match(messageReview.querySelector('p').textContent, /rescheduled to.*2:00 PM/i);
  assert.equal(messageReview.querySelector('button').textContent, 'Copy Messenger confirmation');
  assert.equal(row(rescheduledBooking.event_key), null);
  win.document.querySelector('#clinic-daily [data-filter="attention"]').click();
  assert.equal(row(change.event_key), null);
  assert.equal(taskActions.length, 0);
  console.log('PASS: The same card handles rescheduling, keeps the original on a conflict, and clears it from Needs attention on success.');
  console.log('PASS: One card releases the slot, leaves messaging optional, and clears the cancellation from Needs attention.');
} finally {
  dom.window.close();
}
