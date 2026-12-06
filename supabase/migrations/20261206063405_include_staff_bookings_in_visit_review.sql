-- Review manual bookings in Daily Action while keeping report counts Eden-attributed.
create or replace function public.clinic_visit_review_queue(
  p_location uuid, p_from date default null, p_through date default null,
  p_view text default 'open', p_offset integer default 0
) returns jsonb language sql stable security definer set search_path = '' as $$
  with site as materialized (
    select l.id, l.account_id, l.timezone from public.clinic_locations l
    where l.id = p_location and exists (
      select 1 from public.clinic_memberships m where m.account_id = l.account_id and m.user_id = auth.uid()
    )
  ), candidates as (
    select e, f.appointment_at, f.created_at as booking_revision,
      null::public.clinic_visit_completions as visit,
      case when d.decision = 'missed' then 'missed'
        when e.details#>>'{patientVisitCheckIn,version}' = floor(extract(epoch from f.created_at)*1000)::bigint::text
          then case e.details#>>'{patientVisitCheckIn,status}' when 'visited' then 'patient_attended'
            when 'missed' then 'patient_missed' else 'confirm_visit' end
        else 'confirm_visit' end as status,
      clinic_rescue_private.valid_attribution(e,f.appointment_at) as eden_attributed, s.timezone
    from site s join public.clinic_followup_states f on (f.location_id,f.account_id) = (s.id,s.account_id)
    join public.clinic_outcomes e on (e.event_key,e.location_id,e.account_id) = (f.event_key,s.id,s.account_id)
    left join public.clinic_native_calendar_entries c
      on (c.source_event_key,c.location_id,c.starts_at) = (f.event_key,s.id,f.appointment_at) and not c.cancelled
    left join clinic_rescue_private.visit_review_decisions d
      on d.event_key = e.event_key and d.booking_revision = f.created_at and d.visit_revision is null
    where f.action = 'booked' and coalesce(c.ends_at, f.appointment_at + interval '2 hours') <= now()
      and ((e.channel = 'staff_booking' and coalesce(e.details->>'demo','false') <> 'true')
        or clinic_rescue_private.valid_attribution(e,f.appointment_at))
      and not exists (
        select 1 from public.clinic_visit_completions v
        where (v.location_id,v.account_id) = (s.id,s.account_id)
          and (v.event_key = e.event_key or v.eden_event_key = e.event_key)
      )
    union all
    select e, v.appointment_at, f.created_at, v,
      case when v.amount_minor = 0 and d.decision = 'free' then 'free'
        when d.decision = 'unpaid' then 'unpaid' else 'payment_unknown' end,
      clinic_rescue_private.valid_attribution(src,v.appointment_at), s.timezone
    from site s join public.clinic_visit_completions v on (v.location_id,v.account_id) = (s.id,s.account_id)
    join public.clinic_outcomes e on (e.event_key,e.location_id,e.account_id) = (v.event_key,s.id,s.account_id)
    left join public.clinic_outcomes src on (src.event_key,src.location_id,src.account_id) = (v.eden_event_key,s.id,s.account_id)
    left join public.clinic_followup_states f on (f.event_key,f.location_id,f.account_id) = (v.event_key,s.id,s.account_id)
      and f.action = 'booked' and f.appointment_at = v.appointment_at
    left join clinic_rescue_private.visit_review_decisions d on d.event_key = v.event_key
      and d.booking_revision = f.created_at and d.visit_revision = v.revision
    where coalesce(e.details->>'demo','false') <> 'true'
      and (v.amount_minor is null or (v.amount_minor = 0 and d.decision = 'free'))
  ), scoped as materialized (
    select * from candidates
    where (p_from is null or (appointment_at at time zone timezone)::date >= p_from)
      and (p_through is null or (appointment_at at time zone timezone)::date <= p_through)
      and ((p_view <> 'summary' and p_from is null and p_through is null) or eden_attributed)
  ), page as (
    select status, appointment_at, booking_revision,
      jsonb_build_object('event_key',(e).event_key,'location_id',(e).location_id,'channel',(e).channel,
        'occurred_at',(e).occurred_at,'summary',(e).summary,'details',jsonb_build_object(
          'patientName',(e).details->>'patientName','service',(e).details->>'service')) as event,
      case when (visit).event_key is not null then jsonb_build_object(
        'amount_minor',(visit).amount_minor,'currency',(visit).currency,'receipt_ref',(visit).receipt_ref,
        'revision',(visit).revision,'eden_event_key',(visit).eden_event_key) end as visit
    from scoped
    where (p_view = 'open' and status not in ('missed','free'))
       or (p_view = 'resolved' and status in ('missed','free'))
    order by appointment_at desc,(e).event_key
    limit 21 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
    'open_count',(select count(*) from scoped where status not in ('missed','free')),
    'rows',coalesce((select jsonb_agg(to_jsonb(page) order by appointment_at desc,event->>'event_key') from page),'[]'::jsonb)
  ) from site
$$;
