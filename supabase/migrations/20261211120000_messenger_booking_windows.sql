begin;

-- Existing rules keep their single booking window until a manager edits them.
alter table public.clinic_messenger_auto_booking_rules add column booking_windows jsonb;

CREATE OR REPLACE FUNCTION public.workspace_messenger_auto_booking(p_location uuid, p_service text DEFAULT NULL::text, p_enabled boolean DEFAULT NULL::boolean, p_weekdays smallint[] DEFAULT NULL::smallint[], p_opens time without time zone DEFAULT NULL::time without time zone, p_closes time without time zone DEFAULT NULL::time without time zone, p_duration integer DEFAULT NULL::integer, p_notice integer DEFAULT NULL::integer, p_select_eden boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  normalized text := public.messenger_auto_booking_service(p_service);
  enrolled boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.clinic_locations l join public.clinic_memberships m on m.account_id = l.account_id
      where l.id = p_location and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ) then
    raise exception using errcode = '42501', message = 'Owner or admin access required';
  end if;
  enrolled := exists(select 1 from public.clinic_messenger_auto_booking_pilots where location_id = p_location);
  if p_select_eden then
    if not enrolled or p_service is not null
      or exists (select 1 from public.clinic_google_calendars where location_id = p_location) then
      raise exception using errcode = '22023', message = 'Eden Calendar selection is unavailable for this location';
    end if;
    perform public.activate_clinic_eden_schedule(p_location);
  end if;
  if p_service is not null then
    if not enrolled or p_enabled is null then
      raise exception using errcode = '22023', message = 'Automatic booking is unavailable for this location';
    end if;
    if p_enabled then
      if not exists (select 1 from public.clinic_eden_schedule where location_id = p_location) then
        raise exception using errcode = '22023', message = 'Select Eden Calendar first';
      end if;
      insert into public.clinic_messenger_auto_booking_rules
        (location_id,service,weekday_hours,opens_at,closes_at,duration_minutes,minimum_notice_minutes)
        values (p_location,normalized,p_weekdays,p_opens,p_closes,p_duration,p_notice)
      on conflict (location_id,service) do update set weekday_hours = excluded.weekday_hours,
        opens_at = excluded.opens_at, closes_at = excluded.closes_at,
        duration_minutes = excluded.duration_minutes, minimum_notice_minutes = excluded.minimum_notice_minutes, booking_windows = null;
    else
      delete from public.clinic_messenger_auto_booking_rules where location_id = p_location and service = normalized;
    end if;
  end if;
  return jsonb_build_object('enrolled', enrolled,
    'canSelectEden', enrolled and not exists(select 1 from public.clinic_google_calendars where location_id = p_location),
    'edenCalendar', exists(select 1 from public.clinic_eden_schedule where location_id = p_location),
    'multipleWindows', true,
    'rules', coalesce((select jsonb_agg(to_jsonb(r) - 'location_id' order by r.service)
      from public.clinic_messenger_auto_booking_rules r where r.location_id = p_location), '[]'::jsonb));
end;
$function$;

create function public.save_messenger_auto_booking_windows(
  p_location uuid, p_service text, p_duration integer, p_notice integer, p_windows jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  window_row record;
  used_days smallint[] := '{}';
  first_days smallint[];
  first_opens time;
  first_closes time;
begin
  if coalesce(jsonb_typeof(p_windows), '') <> 'array' then
    raise exception using errcode = '22023', message = 'Add at least one booking window';
  end if;
  if jsonb_array_length(p_windows) not between 1 and 7
    or p_duration is null or p_duration not between 5 and 180
    or p_notice is null or p_notice not between 0 and 1440
    or nullif(btrim(p_service), '') is null then
    raise exception using errcode = '22023', message = 'Invalid booking settings';
  end if;
  for window_row in
    select * from jsonb_to_recordset(p_windows) w(days smallint[], opens time, closes time)
  loop
    if coalesce(cardinality(window_row.days), 0) not between 1 and 7
      or array_position(window_row.days, null) is not null
      or not (window_row.days <@ array[0,1,2,3,4,5,6]::smallint[])
      or cardinality(window_row.days) <> (select count(distinct day) from unnest(window_row.days) as day)
      or window_row.days && used_days
      or window_row.opens is null or window_row.closes is null
      or window_row.closes - window_row.opens < make_interval(mins => p_duration) then
      raise exception using errcode = '22023', message = 'Choose unique days and hours that fit the appointment for each window';
    end if;
    if first_days is null then
      first_days := window_row.days;
      first_opens := window_row.opens;
      first_closes := window_row.closes;
    end if;
    used_days := used_days || window_row.days;
  end loop;

  -- Reuse the existing location, role, enrollment and calendar checks.
  perform public.workspace_messenger_auto_booking(
    p_location, p_service, true, first_days, first_opens, first_closes, p_duration, p_notice
  );
  update public.clinic_messenger_auto_booking_rules
    set booking_windows = p_windows
    where location_id = p_location and service = public.messenger_auto_booking_service(p_service);
  return public.workspace_messenger_auto_booking(p_location);
end;
$$;
revoke all on function public.save_messenger_auto_booking_windows(uuid,text,integer,integer,jsonb) from public, anon, authenticated;
grant execute on function public.save_messenger_auto_booking_windows(uuid,text,integer,integer,jsonb) to authenticated;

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
  local_end timestamp;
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
    local_end := ends at time zone site_zone;
    if starts <= clock_timestamp() + make_interval(mins => rule.minimum_notice_minutes)
      or starts at time zone site_zone <> proposed or local_end <> proposed + duration
      or local_end::date <> proposed::date
      or (case when rule.booking_windows is null then
        not (extract(dow from proposed)::smallint = any(rule.weekday_hours))
        or proposed::time < rule.opens_at or local_end::time > rule.closes_at
      else not exists (
        select 1 from jsonb_to_recordset(rule.booking_windows) w(days smallint[], opens time, closes time)
        where extract(dow from proposed)::smallint = any(w.days)
          and proposed::time >= w.opens and local_end::time <= w.closes
      ) end) then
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

commit;
