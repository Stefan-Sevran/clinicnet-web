-- Decisions add context to existing bookings and receipts. The payment ledger
-- remains the source of truth for Revenue Rescue.
create table clinic_rescue_private.visit_review_decisions (
  event_key text primary key references public.clinic_outcomes(event_key),
  booking_revision timestamptz not null,
  visit_revision integer,
  decision text not null check (decision in ('missed', 'unpaid', 'free')),
  decided_at timestamptz not null default clock_timestamp(),
  decided_by uuid not null,
  check ((decision = 'missed') = (visit_revision is null))
);
alter table clinic_rescue_private.visit_review_decisions enable row level security;
revoke all on clinic_rescue_private.visit_review_decisions from public, anon, authenticated;

create function public.clinic_visit_review_queue(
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
      true as eden_attributed, s.timezone
    from site s join public.clinic_followup_states f on (f.location_id,f.account_id) = (s.id,s.account_id)
    join public.clinic_outcomes e on (e.event_key,e.location_id,e.account_id) = (f.event_key,s.id,s.account_id)
    left join public.clinic_native_calendar_entries c
      on (c.source_event_key,c.location_id,c.starts_at) = (f.event_key,s.id,f.appointment_at) and not c.cancelled
    left join clinic_rescue_private.visit_review_decisions d
      on d.event_key = e.event_key and d.booking_revision = f.created_at and d.visit_revision is null
    where f.action = 'booked' and coalesce(c.ends_at, f.appointment_at + interval '2 hours') <= now()
      and clinic_rescue_private.valid_attribution(e,f.appointment_at)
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

create function public.resolve_clinic_visit_review(
  p_location uuid, p_event text, p_booking_revision timestamptz,
  p_visit_revision integer, p_decision text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  booking public.clinic_followup_states%rowtype;
  visit public.clinic_visit_completions%rowtype;
  clinic_account uuid;
begin
  select l.account_id into clinic_account from public.clinic_locations l where l.id = p_location
  and exists (select 1 from public.clinic_memberships m where m.account_id = l.account_id and m.user_id = auth.uid());
  if not found then raise exception 'Location unavailable' using errcode = '42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event,0));
  select * into booking from public.clinic_followup_states
  where (event_key,location_id,account_id) = (p_event,p_location,clinic_account);
  if booking.action is distinct from 'booked' or booking.created_at is distinct from p_booking_revision
    or p_booking_revision is null or booking.appointment_at is null or booking.appointment_at > now()
    then raise exception 'The booking changed. Refresh before reviewing.'; end if;

  if not exists (select 1 from public.clinic_outcomes e
    where (e.event_key,e.location_id,e.account_id) = (p_event,p_location,clinic_account)
      and coalesce(e.details->>'demo','false') <> 'true'
      and (e.channel = 'staff_booking' or clinic_rescue_private.valid_attribution(e,booking.appointment_at)))
    then raise exception 'Choose a live booking'; end if;

  select * into visit from public.clinic_visit_completions
    where (event_key,location_id,account_id) = (p_event,p_location,clinic_account);
  if visit.revision is distinct from p_visit_revision then raise exception 'The visit changed. Refresh before reviewing.'; end if;

  if p_decision = 'reopen' and visit.event_key is null then
    delete from clinic_rescue_private.visit_review_decisions
      where event_key = p_event and booking_revision = p_booking_revision and decision = 'missed';
    return;
  elsif p_decision = 'missed' and visit.event_key is null then
    if coalesce((select c.ends_at from public.clinic_native_calendar_entries c
      where (c.source_event_key,c.location_id,c.starts_at) = (p_event,p_location,booking.appointment_at)
        and not c.cancelled), booking.appointment_at + interval '2 hours') > now()
      then raise exception 'Review missed visits after the appointment ends'; end if;
    if exists (select 1 from public.clinic_visit_completions v where v.eden_event_key = p_event
       and (v.location_id,v.account_id) = (p_location,clinic_account))
      then raise exception 'This booking already has a completed visit'; end if;
  elsif p_decision in ('unpaid','free') and visit.event_key is not null and visit.amount_minor is null
      and visit.appointment_at = booking.appointment_at then
    if p_decision = 'free' then
      perform public.record_clinic_visit(p_location,p_event,booking.appointment_at,visit.revision,0,
        visit.currency,visit.eden_event_key,visit.receipt_ref);
      select revision into visit.revision from public.clinic_visit_completions
        where (event_key,location_id,account_id) = (p_event,p_location,clinic_account);
    end if;
  else
    raise exception 'This decision does not match the visit. Refresh before reviewing.';
  end if;

  insert into clinic_rescue_private.visit_review_decisions(event_key,booking_revision,visit_revision,decision,decided_by)
    values(p_event,p_booking_revision,visit.revision,p_decision,auth.uid())
  on conflict(event_key) do update
    set booking_revision = excluded.booking_revision, visit_revision = excluded.visit_revision,
      decision = excluded.decision, decided_at = clock_timestamp(), decided_by = excluded.decided_by;
end
$$;

revoke all on function public.clinic_visit_review_queue(uuid,date,date,text,integer),
  public.resolve_clinic_visit_review(uuid,text,timestamptz,integer,text) from public, anon;
grant execute on function public.clinic_visit_review_queue(uuid,date,date,text,integer),
  public.resolve_clinic_visit_review(uuid,text,timestamptz,integer,text) to authenticated;
