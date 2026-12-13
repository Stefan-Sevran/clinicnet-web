begin;

-- Apply the same schedule, notice and collision decision to bookings and to setup checks.
create function public.messenger_auto_booking_slot_available(
  p_rule public.clinic_messenger_auto_booking_rules,
  p_start timestamp, p_zone text, p_now timestamptz, p_occupied boolean
) returns boolean language plpgsql stable set search_path = ''
as $$
declare
  duration interval := make_interval(mins => p_rule.duration_minutes);
  starts timestamptz := p_start at time zone p_zone;
  local_end timestamp := (starts + duration) at time zone p_zone;
begin
  if p_rule.service is null or p_start is null or not isfinite(p_start) or p_occupied then
    return false;
  end if;
  return not (
    starts <= p_now + make_interval(mins => p_rule.minimum_notice_minutes)
      or starts at time zone p_zone <> p_start or local_end <> p_start + duration
      or local_end::date <> p_start::date
      or (case when p_rule.booking_windows is null then
        not (extract(dow from p_start)::smallint = any(p_rule.weekday_hours))
        or p_start::time < p_rule.opens_at or local_end::time > p_rule.closes_at
      else not exists (
        select 1 from jsonb_to_recordset(p_rule.booking_windows) w(days smallint[], opens time, closes time)
        where extract(dow from p_start)::smallint = any(w.days)
          and p_start::time >= w.opens and local_end::time <= w.closes
      ) end)
  );
end;
$$;
revoke all on function public.messenger_auto_booking_slot_available(
  public.clinic_messenger_auto_booking_rules,timestamp,text,timestamptz,boolean
) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reserve_messenger_auto_booking(p_account uuid, p_location uuid, p_event text, p_turn text, p_details jsonb, p_primary timestamp without time zone, p_backup timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  site_zone text;
  rule public.clinic_messenger_auto_booking_rules%rowtype;
  existing public.clinic_native_calendar_entries%rowtype;
  proposed timestamp;
  starts timestamptz;
  ends timestamptz;
  duration interval;
  booked_at timestamptz;
  reference text := left(p_event, 12);
begin
  select timezone into site_zone from public.clinic_locations where id = p_location and account_id = p_account;
  if site_zone is null or coalesce(p_event, '') !~ '^[a-f0-9]{64}$' or coalesce(p_turn, '') !~ '^[a-f0-9]{64}$'
    or coalesce(p_details->>'pageId', '') !~ '^[0-9]{5,30}$' or coalesce(p_details->>'senderId', '') !~ '^[0-9]{5,30}$'
    or coalesce(length(btrim(p_details->>'patientName')), 0) not between 1 and 80
    or coalesce(length(btrim(p_details->>'service')), 0) not between 1 and 100
    or p_primary is null or not isfinite(p_primary) or (p_backup is not null and not isfinite(p_backup)) then
    raise exception using errcode = '22023', message = 'Invalid Messenger appointment request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('clinic-schedule:' || p_location::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_event, 0));
  select c.* into existing from public.clinic_native_calendar_entries c
    join public.clinic_outcomes o on o.event_key = c.source_event_key and o.location_id = c.location_id
      and o.account_id = p_account and o.details->>'automaticBookingTurn' = p_turn
    where c.location_id = p_location and c.source_event_key = p_event;
  if found then
    select created_at into booked_at from public.clinic_followup_states where event_key = p_event
      and location_id = p_location and account_id = p_account and action = 'booked';
    if existing.cancelled or booked_at is null then return jsonb_build_object('status', 'changed'); end if;
    return jsonb_build_object('status', 'booked', 'starts_at', existing.starts_at, 'timezone', site_zone,
      'reference', reference, 'version', floor(extract(epoch from booked_at) * 1000)::bigint);
  end if;
  if exists (select 1 from public.clinic_outcomes where event_key = p_event) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if not exists (select 1 from public.clinic_eden_schedule where location_id = p_location) then
    return jsonb_build_object('status', 'disabled');
  end if;
  select * into rule from public.clinic_messenger_auto_booking_rules where location_id = p_location
    and service = public.messenger_auto_booking_service(p_details->>'service') for share;
  if not found then return jsonb_build_object('status', 'disabled'); end if;
  duration := make_interval(mins => rule.duration_minutes);

  foreach proposed in array array[p_primary, p_backup] loop
    if proposed is null then continue; end if;
    starts := proposed at time zone site_zone;
    ends := starts + duration;
    if not public.messenger_auto_booking_slot_available(
      rule, proposed, site_zone, clock_timestamp(),
      exists (
        select 1 from public.clinic_native_calendar_entries c
        where c.location_id = p_location and not c.cancelled
          and tstzrange(c.starts_at, c.ends_at, '[)') && tstzrange(starts, ends, '[)')
      )
    ) then
      continue;
    end if;
    begin
      insert into public.clinic_native_calendar_entries
        (location_id,id,kind,title,service,starts_at,ends_at,source_event_key)
        values (p_location,gen_random_uuid(),'appointment',p_details->>'patientName',
          p_details->>'service',starts,ends,p_event);
    exception when exclusion_violation then
      continue;
    end;
    insert into public.clinic_outcomes
      (event_key,clinic_id,account_id,location_id,channel,kind,status,summary,details,notification_state)
      values (p_event,p_location,p_account,p_location,'facebook_messenger','booking.requested','AWAITING_CLINIC',
        'Messenger booking',p_details || jsonb_build_object('bookingId',p_event,
          'appointmentDurationMinutes',rule.duration_minutes,'automaticBookingTurn',p_turn),'not_configured');
    insert into public.clinic_followup_actions
      (account_id,location_id,event_key,action,appointment_at,patient_messenger_event_key)
      values (p_account,p_location,p_event,'booked',starts,p_turn) returning created_at into booked_at;
    -- The Messenger turn sends the confirmation directly, as in self-rescheduling.
    insert into public.clinic_messenger_deliveries (event_key,revision,kind,state,resolved_at)
      values (p_event,booked_at,'confirmation','skipped',clock_timestamp());
    return jsonb_build_object('status', 'booked', 'starts_at', starts, 'timezone', site_zone,
      'reference', reference, 'version', floor(extract(epoch from booked_at) * 1000)::bigint);
  end loop;
  return jsonb_build_object('status', 'unavailable');
end;
$function$;

-- Read only. Use hypothetical availability so a genuinely full clinic can pass setup.
create function public.check_workspace_messenger_auto_booking(
  p_location uuid, p_service text, p_staff_service text default null
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  site_zone text;
  configured public.clinic_messenger_auto_booking_rules%rowtype;
  staff_only public.clinic_messenger_auto_booking_rules%rowtype;
  check_time timestamptz := statement_timestamp();
  first_slot timestamp;
  backup_slot timestamp;
  free_pass boolean;
  staff_pass boolean;
  occupied_pass boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.clinic_locations l join public.clinic_memberships m on m.account_id = l.account_id
      where l.id = p_location and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception using errcode = '42501', message = 'Owner or admin access required';
  end if;
  if not exists (select 1 from public.clinic_messenger_auto_booking_pilots where location_id = p_location) then
    return jsonb_build_object('status', 'not_enrolled');
  end if;
  if not exists (select 1 from public.clinic_eden_schedule where location_id = p_location) then
    return jsonb_build_object('status', 'calendar_required');
  end if;
  select timezone into site_zone from public.clinic_locations where id = p_location;
  if not exists (select 1 from pg_timezone_names where name = site_zone) then
    return jsonb_build_object('status', 'timezone_required');
  end if;
  select * into configured from public.clinic_messenger_auto_booking_rules
    where location_id = p_location and service = public.messenger_auto_booking_service(p_service);
  if not found then
    return jsonb_build_object('status', 'rule_missing');
  end if;
  select * into staff_only from public.clinic_messenger_auto_booking_rules
    where location_id = p_location and service = public.messenger_auto_booking_service(p_staff_service);
  if found then
    return jsonb_build_object('status', 'staff_rule_changed');
  end if;

  -- Sample the configured opening times across two future weeks, including legacy schedules.
  with windows as (
    select * from jsonb_to_recordset(coalesce(configured.booking_windows, jsonb_build_array(
      jsonb_build_object('days', configured.weekday_hours, 'opens', configured.opens_at)
    ))) w(days smallint[], opens time)
  ), candidates as (
    select (check_time at time zone site_zone)::date + day_offset + w.opens as slot
    from generate_series(2, 15) as offsets(day_offset) cross join windows w
    where extract(dow from (check_time at time zone site_zone)::date + day_offset)::smallint = any(w.days)
  )
  select min(slot), max(slot) into first_slot, backup_slot from candidates
    where public.messenger_auto_booking_slot_available(configured, slot, site_zone, check_time, false);
  if first_slot is null then
    return jsonb_build_object('status', 'no_eligible_hours');
  end if;

  free_pass := public.messenger_auto_booking_slot_available(configured, first_slot, site_zone, check_time, false);
  staff_pass := not public.messenger_auto_booking_slot_available(staff_only, first_slot, site_zone, check_time, false);
  occupied_pass := not public.messenger_auto_booking_slot_available(configured, first_slot, site_zone, check_time, true)
    and (backup_slot = first_slot
      or public.messenger_auto_booking_slot_available(configured, backup_slot, site_zone, check_time, false));
  return jsonb_build_object(
    'status', case when free_pass and staff_pass and occupied_pass then 'ready' else 'check_failed' end,
    'checks', jsonb_build_object('enabledFree', free_pass, 'staffReview', staff_pass, 'occupiedFallback', occupied_pass)
  );
end;
$$;
revoke all on function public.check_workspace_messenger_auto_booking(uuid,text,text) from public, anon, authenticated;
grant execute on function public.check_workspace_messenger_auto_booking(uuid,text,text) to authenticated;

commit;
