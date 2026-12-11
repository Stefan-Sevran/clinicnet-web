import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {setTimeout as pause} from 'node:timers/promises';

const {JSDOM} = createRequire(import.meta.url)(process.env.EDEN_JSDOM_MODULE || 'jsdom');
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [html, rescue, workspace] = await Promise.all([
  read('clinic/index.html'), read('assets/clinic-rescue.js'), read('assets/clinic.js')
]);
const locationId = '98db12cc-4f63-4118-83a4-105432924282';
const accountId = '20000000-0000-4000-8000-000000000002';
const reportId = '30000000-0000-4000-8000-000000000003';

for (const requestedLocation of [null, locationId, 'other']) {
  const url = new URL('https://workspace.test/clinic/?view=daily');
  if (requestedLocation) {
    url.searchParams.set('location', requestedLocation);
    url.searchParams.set('report', reportId);
  }
  const dom = new JSDOM(html,{url,runScripts:'outside-only'});
  try {
    const win = dom.window;
    const calls = [];
    win.edenClinicPreview = true;
    let copiedUrl;
    Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async text=>{ copiedUrl = text; }}});
    const manualCalls = [];
    const first = {event_key:'urgent',account_id:accountId,location_id:locationId,channel:'website_chat',
      kind:'booking.requested',summary:'New consultation',occurred_at:'2026-11-19T04:00:00Z',
      details:{patientName:'Test patient',contact:'555 555 5555',service:'Consultation'}};
    const second = {event_key:'handled',account_id:accountId,location_id:locationId,channel:'website_chat',
      kind:'inquiry.followup_needed',summary:'Completed follow-up',occurred_at:'2026-11-20T05:00:00Z',details:{}};
    const moved = {event_key:'moved',account_id:accountId,location_id:locationId,channel:'facebook_messenger',
      kind:'booking.requested',summary:'Messenger booking request',occurred_at:'2026-11-18T04:00:00Z',
      details:{service:'Cleaning',requestedTime:'December 7 at 4 PM',
        patientVisitCheckIn:{status:'visited',version:Date.parse('2026-12-06T04:00:00Z')}}};
    let websiteStatus = requestedLocation === null ? 'requested' : 'connected';
    win.fetch = async raw => {
      const request = new URL(raw);
      const responses = {
        '/clinic/public-config':{supabaseUrl:'https://example.test',publishableKey:'fixture'},
        '/clinic/accounts':[{id:accountId,name:'Demo clinic'}],
        '/clinic/locations':[{id:locationId,name:'Cebu fixture',timezone:'Asia/Manila'}],
        '/clinic/bookings':[], '/clinic/inbox':[second,first,moved], '/clinic/connections':[{channel:'website_chat',status:websiteStatus}]
      };
      assert.ok(Object.hasOwn(responses,request.pathname),request.pathname);
      calls.push(request);
      return Response.json(responses[request.pathname]);
    };
    win.supabase = {createClient:()=>({
      auth:{getSession:async()=>({data:{session:{access_token:'fixture',user:{id:'owner',email:'owner@example.test'}}}}),onAuthStateChange(){}},
      rpc:async(name,args)=>{
        if (['create_manual_clinic_booking','record_clinic_walkin'].includes(name)) {
          manualCalls.push([name,args]);
          return {error:{code:'23505'}};
        }
        return {data:[]};
      },
      from(table){
        const builder = {select:()=>builder,eq:()=>builder,order:()=>builder,in:()=>builder,
          maybeSingle:async()=>({data:table==='clinic_memberships'?{role:'owner'}:null}),
          then(resolve){resolve({data:table==='clinic_followup_states'?[{event_key:'handled',action:'handled'},
            {event_key:'moved',action:'booked',recorded_action:'rescheduled',actor_user_id:null,
              created_at:'2026-12-06T04:00:00Z',previous_appointment_at:'2026-12-07T08:00:00Z',
              appointment_at:'2026-12-07T02:00:00Z'}]:[]});}};
        return builder;
      }
    })};
    win.eval(rescue + '\n' + workspace);
    const status = win.document.querySelector('#clinic-status');
    for (let i=0;i<100 && !['success','error'].includes(status.dataset.kind);i++) await pause(10);
    assert.equal(status.textContent,'Workspace loaded for Cebu fixture.');
    const reports = win.document.querySelector('#clinic-rescue');
    assert.equal(reports.hidden,false);
    assert.equal(reports.open,requestedLocation===locationId);
    assert.equal(win.document.querySelector('#clinic-revenue-view').hidden,requestedLocation!==locationId);
    if (requestedLocation===null) {
      const cards = [...win.document.querySelectorAll('#clinic-inbox article')];
      assert.equal(cards[0].dataset.eventKey,'urgent');
      assert.equal(cards[1].dataset.eventKey,'handled');
      assert.equal(cards[0].querySelector('.clinic-inbox-controls > button').textContent,'Confirm booking');
      assert.equal(cards[0].querySelector('.clinic-inbox-more').open,false);
      const details = cards[0].querySelector('.clinic-inbox-detail');
      assert.equal(details.open,false);
      assert.ok(details.textContent.includes('Test patient'));
      const movedCard = cards.find(card=>card.dataset.eventKey==='moved');
      assert.match(movedCard.textContent,/Patient rescheduled via Messenger · .*4:00.* → .*10:00/);
      assert.match(movedCard.textContent,/Patient confirmed attendance/);
      assert.match(movedCard.querySelector('.clinic-inbox-detail').textContent,/Original requested time · December 7 at 4 PM/);
      assert.ok([...movedCard.children].every(child=>!child.matches('small') || !child.textContent.includes('Original requested time')));
      win.document.querySelector('#clinic-daily-attention').click();
      assert.equal(win.document.querySelectorAll('#clinic-inbox article').length,1);
      win.document.querySelector('#clinic-add-booking').click();
      const form = win.document.querySelector('#clinic-add-booking-form');
      const {bookingDate,bookingHour,bookingMinute,appointment,entryType,patientName,service} = form.elements;
      assert.equal(appointment.disabled,true);
      const change = (field,value)=>{
        field.value = value;
        field.dispatchEvent(new win.Event('change'));
      };
      change(bookingDate,'2099-12-07');
      change(bookingHour,'15');
      assert.deepEqual([...bookingMinute.options].slice(1).map(option=>option.value),
        ['00','05','10','15','20','25','30','35','40','45','50','55']);
      bookingMinute.value='10';
      patientName.value='Test patient';
      service.value='Cleaning';
      form.requestSubmit();
      await pause(0);
      assert.equal(manualCalls[0][0],'create_manual_clinic_booking');
      assert.equal(manualCalls[0][1].p_local_time,'2099-12-07T15:10');
      assert.match(form.textContent,/That time is unavailable/);
      assert.equal(bookingMinute.value,'10');
      assert.equal(appointment.disabled,true);
      change(entryType,'walkin');
      assert.equal(bookingDate.disabled,true);
      assert.equal(appointment.disabled,false);
      appointment.value='2000-01-01T14:52';
      form.requestSubmit();
      await pause(0);
      assert.equal(manualCalls[1][0],'record_clinic_walkin');
      assert.equal(manualCalls[1][1].p_local_time,'2000-01-01T14:52');
      const website = win.document.querySelector('#clinic-channel-website_chat');
      const checkWebsite = () => website.querySelector('#clinic-website-check-inbox');
      const untilText = async text => {
        for (let i=0;i<100 && !website.textContent.includes(text);i++) await pause(10);
        assert.ok(website.textContent.includes(text),text);
      };
      const guide = website.querySelector('.clinic-website-connection');
      assert.equal(guide.open,false);
      assert.equal(guide.querySelector('summary').textContent,'Connect your AI receptionist to your website');
      const liveEditor = [...website.querySelectorAll('a')].find(link=>link.textContent==='Open live editor in a new tab');
      assert.equal(new URL(liveEditor.href).origin,'https://clinicnet.live');
      assert.equal(liveEditor.target,'_blank');
      guide.open = true;
      [...guide.querySelectorAll('button')].find(button=>button.textContent==='Copy link').click();
      await pause(0);
      assert.equal(copiedUrl,'https://clinicnet.live/clinic/harborlight/');
      checkWebsite().click();
      await untilText('No test message in staging.');
      assert.equal(website.querySelector('.clinic-website-connection').open,true);
      websiteStatus = 'connected';
      checkWebsite().click();
      await untilText('Website requests are reaching Daily Action');
      assert.equal(checkWebsite(),null);
    }
    reports.open = true;
    for (let i=0;i<100 && !reports.textContent.includes('Set up reporting');i++) await pause(10);
    assert.match(reports.textContent,/Set up reporting/);
    const inbox = calls.find(request=>request.pathname==='/clinic/inbox');
    assert.equal(inbox.searchParams.get('accountId'),accountId);
    assert.equal(inbox.searchParams.get('locationId'),locationId);
  } finally { dom.window.close(); }
}
console.log('PASS signed-in Daily Action loads and report links respect the selected location.');

const dom = new JSDOM(html,{url:'https://workspace.test/clinic/?view=daily',runScripts:'outside-only'});
try {
  const { window:win } = dom;
  const document = win.document;
  const api = win.eval(rescue + '\nClinicRescue');
  const coin = (minor,currency) => {
    const formatter = new win.Intl.NumberFormat(undefined,{style:'currency',currency});
    return formatter.format(minor / 10 ** formatter.resolvedOptions().maximumFractionDigits);
  };
  const appointment = '2026-11-19T04:00:00Z';
  const early = '2026-11-19T03:00:00Z';
  const late = '2026-11-19T05:00:00Z';
  const event = {location_id:locationId,event_key:'walk-in',channel:'staff_booking'};
  const events = [
    {event_key:'valid',channel:'website_chat',kind:'booking.requested',occurred_at:early},
    {event_key:'late',channel:'facebook_messenger',kind:'booking.requested',occurred_at:late},
    {event_key:'demo',channel:'ai_phone',kind:'call.followup_needed',occurred_at:early,details:{demo:true}}
  ];
  async function payment(raw,currency,expected,{confirm=false,visit,invalid=false}={}) {
    const row = document.createElement('div');
    document.body.append(row);
    const calls = [];
    const formClient = {rpc:async (name,args)=>{calls.push([name,args]);return {};}};
    api.visitControls(row,{event,latest:{appointment_at:appointment},events,client:formClient,currency,
      timezone:'Asia/Manila',visit,refresh:async()=>row.remove()});
    row.querySelector('button').click();
    const form = row.querySelector('form');
    const input = form.querySelector('input');
    const save = form.querySelector('button:not([type="button"])');
    const source = form.querySelectorAll('select')[1];
    assert.deepEqual([...source.options].map(option=>option.value),['','valid']);
    source.value = 'valid';
    if (raw !== undefined) input.value = raw;
    input.dispatchEvent(new win.Event('input'));
    function submit() {form.dispatchEvent(new win.Event('submit',{cancelable:true}));}
    if (confirm || invalid) {
      assert.equal(save.disabled,true);
      submit();
      assert.equal(calls.length,0,'An unresolved payment must never reach the RPC');
      if(invalid) {row.remove();return;}
      const choice = [...form.querySelectorAll('button')].find(button=>button.textContent==='Use '+coin(expected,currency));
      assert.ok(choice);
      choice.click();
    }
    assert.equal(save.disabled,false);
    const expectedPreview = expected === null ? 'Will record the visit with the amount unknown.' : 'Will record '+coin(expected,currency);
    assert.ok(form.textContent.includes(expectedPreview));
    submit();
    await pause(0);
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],'record_clinic_visit');
    assert.equal(calls[0][1].p_amount_minor,expected);
    assert.equal(calls[0][1].p_currency,currency);
    assert.equal(calls[0][1].p_source,'valid');
  }
  await payment('5000','PHP',500000);
  await payment('5,000','PHP',500000,{confirm:true});
  await payment('5 000','PHP',500000);
  await payment('5.000','PHP',500000,{confirm:true});
  await payment('5.000 PHP','PHP',500000,{confirm:true});
  await payment('5.000','PHP',500,{confirm:true});
  await payment('฿5,000.25','THB',500025);
  await payment('USD 5.000,25','USD',500025);
  await payment('S$85.90','SGD',8590);
  await payment('RM85.90','MYR',8590);
  await payment('850.000 ₫','VND',850000);
  await payment('¥5,000','JPY',5000);
  await payment(undefined,'JPY',5000,{visit:{currency:'JPY',amount_minor:5000,revision:1}});
  await payment('¥5000.50','JPY',null,{invalid:true});
  await payment('₫5000,50','VND',null,{invalid:true});
  assert.equal(api.defaultCurrency('Asia/Manila'),'PHP');
  assert.equal(api.defaultCurrency('Asia/Bangkok'),'THB');
  await payment('0','THB',0);
  await payment('','PHP',null);
  await payment('0','THB',0,{visit:{currency:'THB',amount_minor:200,revision:1}});
  await payment('','PHP',null,{visit:{currency:'PHP',amount_minor:200,revision:1},invalid:true});
  await payment('5,00.00','PHP',null,{invalid:true});
  await payment('5,000 USD','PHP',null,{invalid:true});
  await payment('1e4','PHP',null,{invalid:true});
  await payment('1000000000','PHP',null,{invalid:true});

  const privateCalls = [];
  const counted = [
    {ref:'request-1',channel:'website_chat',inquiry_at:early,visit_at:appointment,amount_minor:500000,estimated_fee_minor:75000,free:false},
    {ref:'request-2',channel:'facebook_messenger',inquiry_at:early,visit_at:appointment,amount_minor:800000,estimated_fee_minor:120000,free:false},
    {ref:'request-3',channel:'ai_phone',inquiry_at:early,visit_at:appointment,amount_minor:100000,estimated_fee_minor:0,free:true}
  ];
  const period = {period_start:'2026-11-19',through:'2026-11-19',currency:'PHP',rate_bps:1500,
    eligible_minor:1300000,collected_minor:1400000,estimated_share_minor:195000,counted_visits:counted};
  const historical = {id:reportId,kind:'settlement',period_start:'2026-10-01',period_end:'2026-11-01',approved_at:early,
    snapshot:{...period,share_minor:195000,channels:{},entries:[]}};
  let resolvedMissed = false;
  const reportedVisit = {
    appointment_at:appointment,booking_revision:early,status:'patient_attended',visit:null,
    event:{event_key:'patient-reply',location_id:locationId,channel:'facebook_messenger',
      summary:'Test visit',occurred_at:early,details:{service:'Cleaning'}}
  };
  const client = {
    async rpc(name,args) {
      privateCalls.push([name,args]);
      if (name==='resolve_clinic_visit_review') {
        resolvedMissed = args.p_decision==='missed';
        return {data:null};
      }
      if (name==='clinic_visit_review_queue') return {data:{
        open_count:resolvedMissed?0:1,
        rows:args.p_view==='summary'?[]:args.p_view==='resolved' && resolvedMissed?
          [{...reportedVisit,status:'missed'}]:!resolvedMissed?[reportedVisit]:[]
      }};
      return {data:name==='current_rescue_period' ? period : name==='clinic_visit_attribution_reviews' ?
        [{reference:'Review fixture',channel:'website_chat',inquiry_at:late,visit_at:appointment}] : null};
    },
    from(table) {
      const builder = {
        select:()=>builder,eq:(field,value)=>{
          assert.equal(field,'location_id');assert.equal(value,locationId);return builder;
        },
        order:()=>builder,
        maybeSingle:async()=>({data:{currency:'PHP',rate_bps:1500}}),
        then:resolve=>resolve({data:[
          {...historical,id:'results',kind:'results',snapshot:{...historical.snapshot,counted_visits:undefined}},
          historical,
          {...historical,id:'refund',period_start:'2026-09-01',period_end:'2026-10-01',approved_at:null,
            snapshot:{...historical.snapshot,collected_minor:-25000,counted_visits:undefined}}
        ]})
      };
      assert.ok(['clinic_rescue_settings','clinic_rescue_reports'].includes(table));
      return builder;
    }
  };
  const ownerCtx = {client,locationId,timezone:'Asia/Manila',clinicName:'Example',email:'owner@example.test'};
  api.reports({...ownerCtx,manager:false});
  const reports = document.querySelector('#clinic-rescue');
  assert.equal(reports.hidden,true);
  assert.equal(privateCalls.length,0);
  const reviewLink = [];
  api.reports({...ownerCtx,manager:true,openReview:(...dates)=>reviewLink.push(dates)});
  reports.open = true;
  for (let i=0;i<100 && !reports.textContent.includes('Current period so far');i++) await pause(10);
  const figures = reports.querySelector('.clinic-rescue-current');
  assert.match(figures.textContent,/Revenue rescued.*Clinic keeps.*Eden fee.*15%/s);
  assert.ok(figures.textContent.includes(coin(period.collected_minor-period.estimated_share_minor,'PHP')));
  const explanation = figures.querySelector('.clinic-rescued-revenue-lead details');
  assert.equal(explanation.querySelector('summary').textContent,'What counts?');
  assert.equal(explanation.open,false);
  assert.match(explanation.textContent,/Recorded payments linked to eligible Eden requests/);
  for (let i=0;i<100 && !figures.textContent.includes('1 Eden visit needs review');i++) await pause(10);
  figures.querySelector('.clinic-report-review button').click();
  assert.deepEqual(reviewLink,[[period.period_start,period.through]]);
  const [visits,settlement] = [...reports.querySelectorAll('details')].filter(d=>d.firstChild.textContent.startsWith('View counted visits'));
  visits.open = true;
  for (const minor of [195000,75000,120000]) {
    assert.ok((minor===195000 ? reports : visits).textContent.includes(coin(minor,'PHP')));
  }
  assert.ok(visits.textContent.includes('request-1'));
  assert.ok(visits.textContent.includes('Facebook Messenger'));
  assert.ok(visits.textContent.includes('request-3'));
  assert.ok(visits.textContent.includes('Eden fee (0%)'));
  assert.match(visits.textContent,/View counted visits \(3\)/);
  assert.ok(settlement.textContent.includes('request-2'));
  const timeline=reports.querySelector('.clinic-rescue-chart');
  assert.equal(timeline.children.length,2);
  assert.equal(timeline.querySelectorAll('.clinic-rescue-chart-track span').length,4);
  const monthly = reports.querySelector('.clinic-revenue-table');
  assert.match(monthly.tBodies[0].rows[0].textContent,/Draft/);
  assert.match(monthly.tHead.textContent,/Booking revenue.*Eden fee.*Net revenue/);
  assert.ok(monthly.textContent.includes(coin(-25000,'PHP')));
  assert.ok(reports.querySelector('.clinic-report-brand img'));
  assert.ok(reports.querySelector('.clinic-report-actions .clinic-report-approve'));
  timeline.lastElementChild.querySelector('button').click();
  assert.equal(reports.querySelectorAll('.clinic-rescue-card[open]').length,1);
  api.attributionReviews(ownerCtx);
  const reviews = document.querySelector('#clinic-attribution-reviews');
  reviews.open = true;
  for (let i=0;i<100 && !reviews.textContent.includes('Review fixture');i++) await pause(10);
  assert.match(reviews.textContent,/Review fixture.*Website chat/s);
  assert.match(reviews.textContent,/payments stay recorded and are excluded from Revenue Rescued/);
  assert.equal(reviews.querySelector('summary').textContent,'Check visit and inquiry dates');
  api.reviewQueue({...ownerCtx,candidates:()=>[],refresh:async()=>{}});
  const queue = document.querySelector('#clinic-pending-visits');
  queue.open = true;
  for (let i=0;i<100 && !queue.textContent.includes('Patient says they attended');i++) await pause(10);
  assert.match(queue.textContent,/Visits to review \(1\).*Patient says they attended/s);
  const queueButton = label=>[...queue.querySelectorAll('button')].find(node=>node.textContent===label);
  queueButton('Mark missed').click();
  for (let i=0;i<100 && !queue.textContent.includes('Visits to review (0)');i++) await pause(10);
  assert.match(queue.textContent,/Visits to review \(0\)/);
  queueButton('Show resolved').click();
  for (let i=0;i<100 && !queueButton('Return to review');i++) await pause(10);
  assert.match(queue.textContent,/Clinic confirmed missed visit/);
  queueButton('Return to review').click();
  await pause(10);
  assert.equal(resolvedMissed,false);
  assert.ok(privateCalls.every(([,args])=>args.p_location===locationId));
  console.log('PASS payment previews, confirmed amounts, counted visits, and attribution review display.');
} finally {
  dom.window.close();
}
