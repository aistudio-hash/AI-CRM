-- =============================================================================
-- Attendance: company office locations (phase 2 of docs/architecture/ATTENDANCE_GEOFENCE_AND_REMOTE_WORK_PLAN.md)
--
-- Adds the offices an employee may later be required to punch from, and the server-side distance rule, WITHOUT changing any punch:
--  * public.office_locations: code, name, address, map pin, radius (100 m), largest accepted location uncertainty (50 m), pin status
--    UNSET -> PENDING_VERIFICATION -> VERIFIED, active flag, effective dates, who and when. public.office_location_history keeps every change.
--  * A pin is never trusted until a SECOND person confirms it (on site with a reading inside the radius, or by a written map review), and an
--    office can be switched on only once its pin is confirmed. Moving the pin or changing the radius / uncertainty sends it back for
--    confirmation and switches the office off.
--  * private.geo_distance_m (haversine, no extension, no external call) and private.geofence_verdict (WITHIN / OUTSIDE / UNCERTAIN /
--    LOW_ACCURACY: distance + accuracy must fit inside the radius; the radius never stretches for a poor reading).
--  * attendance_settings.geofence_mode = 'OFF'. Nothing reads it yet: Punch In / Punch Out are unchanged by this migration.
--  * Seeds ULWE and PUNE. Their pins come from two public listings each (they agree within 30 m and 15 m) and are stored as
--    PENDING_VERIFICATION and inactive: someone must confirm each pin before it can be used.
--
-- Who: HR staff (not recruiters) and the Super Admin read the offices; the HR Department Head and the Super Admin
-- (private.is_hr_leadership) add offices, set and confirm pins and switch offices on or off. Tables: RLS on, no grants.
-- Additive and safe to run twice (the seed never overwrites an office that exists). Run after 20270410000100.
-- To undo: nothing else depends on these objects yet; they can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.office_locations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  address text not null default '' check (char_length(address) <= 500),
  kind text not null default 'OFFICE' check (kind in ('OFFICE', 'TEMPORARY')),
  latitude numeric(9,6) check (latitude between -90 and 90),
  longitude numeric(9,6) check (longitude between -180 and 180),
  radius_m integer not null default 100 check (radius_m between 25 and 1000),
  max_uncertainty_m integer not null default 50 check (max_uncertainty_m between 10 and 200),
  preferred_accuracy_m integer not null default 30 check (preferred_accuracy_m between 5 and 200),
  pin_status text not null default 'UNSET' check (pin_status in ('UNSET', 'PENDING_VERIFICATION', 'VERIFIED')),
  pin_method text check (pin_method in ('ON_SITE_CAPTURE', 'MAP_ADJUSTED', 'PUBLIC_LISTING')),
  pin_source text check (char_length(pin_source) <= 500),
  pin_accuracy_m integer check (pin_accuracy_m between 0 and 1000),
  pin_set_by uuid references public.profiles(id) on delete set null,
  pin_set_at timestamptz,
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  verification_method text check (verification_method in ('ON_SITE', 'MAP_REVIEW')),
  verification_note text check (char_length(verification_note) <= 500),
  verification_distance_m integer,
  verification_accuracy_m integer,
  active boolean not null default false,
  effective_from date,
  effective_to date,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint office_locations_pin_pair check ((latitude is null) = (longitude is null)),
  constraint office_locations_pin_set_check check ((pin_status = 'UNSET') = (latitude is null)),
  constraint office_locations_verified_check check (pin_status <> 'VERIFIED' or verified_at is not null),
  constraint office_locations_active_check check (not active or pin_status = 'VERIFIED'),
  constraint office_locations_preferred_check check (preferred_accuracy_m <= max_uncertainty_m),
  constraint office_locations_dates_check check (effective_to is null or effective_from is null or effective_to >= effective_from)
);
alter table public.office_locations enable row level security;
revoke all on public.office_locations from public, anon, authenticated;

create table if not exists public.office_location_history (
  id bigint generated always as identity primary key,
  office_id uuid not null references public.office_locations(id) on delete cascade,
  action text not null check (action ~ '^[A-Z][A-Z_]{1,40}$'),
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now(),
  before jsonb,
  after jsonb,
  note text check (char_length(note) <= 500)
);
create index if not exists office_location_history_office_idx on public.office_location_history (office_id, id desc);
alter table public.office_location_history enable row level security;
revoke all on public.office_location_history from public, anon, authenticated;

-- the switch for later phases; nothing reads it in this migration (Punch In / Punch Out are unchanged)
alter table public.attendance_settings add column if not exists geofence_mode text not null default 'OFF';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'attendance_settings_geofence_mode_check') then
    alter table public.attendance_settings add constraint attendance_settings_geofence_mode_check check (geofence_mode in ('OFF', 'SHADOW', 'ENFORCE'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Distance and the geofence rule (pure functions, no external call)
-- ---------------------------------------------------------------------------
-- Great-circle distance in metres (haversine, mean Earth radius 6,371,008.8 m). At office scale the error is centimetres, far below GPS.
create or replace function private.geo_distance_m(p_lat1 numeric, p_lng1 numeric, p_lat2 numeric, p_lng2 numeric)
returns numeric language sql immutable parallel safe set search_path = '' as $$
  select case when p_lat1 is null or p_lng1 is null or p_lat2 is null or p_lng2 is null then null else
    round((2 * 6371008.8 * asin(least(1.0, sqrt(
      power(sin(radians((p_lat2 - p_lat1)::double precision) / 2), 2)
      + cos(radians(p_lat1::double precision)) * cos(radians(p_lat2::double precision))
        * power(sin(radians((p_lng2 - p_lng1)::double precision) / 2), 2)))))::numeric, 1) end
$$;
revoke all on function private.geo_distance_m(numeric, numeric, numeric, numeric) from public, anon, authenticated;

-- The rule (plan §6.2). d = distance to the office, a = the device's reported accuracy, R = radius, U = largest accepted uncertainty.
--   WITHIN        a <= U and d + a <= R  (inside even at the edge of the uncertainty; the exact boundary passes)
--   OUTSIDE       d - a > R              (outside even giving the full uncertainty)
--   LOW_ACCURACY  a > U                  (too imprecise to decide)
--   UNCERTAIN     otherwise              (the uncertainty circle crosses the boundary)
create or replace function private.geofence_verdict(p_distance numeric, p_accuracy numeric, p_radius integer, p_max_uncertainty integer)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when p_distance is null or p_accuracy is null or p_radius is null or p_max_uncertainty is null then null
    when p_distance - p_accuracy > p_radius then 'OUTSIDE'
    when p_accuracy > p_max_uncertainty then 'LOW_ACCURACY'
    when p_distance + p_accuracy <= p_radius then 'WITHIN'
    else 'UNCERTAIN' end
$$;
revoke all on function private.geofence_verdict(numeric, numeric, integer, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- who may add offices, set and confirm pins and switch offices on or off: the HR Department Head and the Super Admin
create or replace function private.require_office_manager() returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_hr_leadership() then
    raise exception 'FORBIDDEN: Only the HR Department Head or the Managing Director can change office locations.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;
revoke all on function private.require_office_manager() from public, anon, authenticated;

-- who may see the offices (and test a location against one): HR staff (not recruiters) and the Super Admin
create or replace function private.require_office_reader() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_hr_staff() then
    raise exception 'FORBIDDEN: Only HR and the Managing Director can see office locations.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_office_reader() from public, anon, authenticated;

-- the checked location of a reading (the same ranges as a punch: private.attendance_location); null when no reading was given
create or replace function private.office_reading(p_lat numeric, p_lng numeric, p_accuracy integer, p_required boolean)
returns table (latitude numeric, longitude numeric, accuracy integer) language plpgsql immutable set search_path = '' as $$
begin
  if p_lat is null and p_lng is null and p_accuracy is null and not p_required then
    return query select null::numeric, null::numeric, null::integer;
    return;
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 or (p_lat = 0 and p_lng = 0) then
    raise exception 'VALIDATION_ERROR: The location is not valid.' using errcode = 'P0001';
  end if;
  if p_accuracy is not null and p_accuracy not between 0 and 100000 then
    raise exception 'VALIDATION_ERROR: The location accuracy is not valid.' using errcode = 'P0001';
  end if;
  return query select round(p_lat, 6), round(p_lng, 6), p_accuracy;
end $$;
revoke all on function private.office_reading(numeric, numeric, integer, boolean) from public, anon, authenticated;

create or replace function private.office_json(o public.office_locations) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', o.id, 'code', o.code, 'name', o.name, 'address', o.address, 'kind', o.kind,
    'latitude', o.latitude, 'longitude', o.longitude, 'radiusM', o.radius_m, 'maxUncertaintyM', o.max_uncertainty_m,
    'preferredAccuracyM', o.preferred_accuracy_m,
    'pinStatus', o.pin_status, 'pinMethod', o.pin_method, 'pinSource', o.pin_source, 'pinAccuracyM', o.pin_accuracy_m,
    'pinSetBy', case when o.pin_set_by is null then null else jsonb_build_object('id', o.pin_set_by,
                  'name', (select p.full_name from public.profiles p where p.id = o.pin_set_by)) end,
    'pinSetAt', o.pin_set_at,
    'verifiedBy', case when o.verified_by is null then null else jsonb_build_object('id', o.verified_by,
                  'name', (select p.full_name from public.profiles p where p.id = o.verified_by)) end,
    'verifiedAt', o.verified_at, 'verificationMethod', o.verification_method, 'verificationNote', o.verification_note,
    'verificationDistanceM', o.verification_distance_m, 'verificationAccuracyM', o.verification_accuracy_m,
    'active', o.active, 'effectiveFrom', o.effective_from, 'effectiveTo', o.effective_to,
    'createdAt', o.created_at, 'updatedAt', o.updated_at)
$$;
revoke all on function private.office_json(public.office_locations) from public, anon, authenticated;

-- one history row and one audit row for every change
create or replace function private.office_log(p_office uuid, p_action text, p_before jsonb, p_after jsonb, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.office_location_history (office_id, action, changed_by, before, after, note)
  values (p_office, p_action, auth.uid(), p_before, p_after, left(p_note, 500));
  perform private.write_audit('OFFICE_LOCATION_' || p_action, 'office_location', p_office, null, null,
    jsonb_build_object('before', p_before, 'after', p_after, 'note', left(p_note, 500)));
end $$;
revoke all on function private.office_log(uuid, text, jsonb, jsonb, text) from public, anon, authenticated;

-- the fields whose change is recorded (no names or times: the history row has who and when)
create or replace function private.office_state(o public.office_locations) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('code', o.code, 'name', o.name, 'address', o.address, 'kind', o.kind, 'latitude', o.latitude,
    'longitude', o.longitude, 'radiusM', o.radius_m, 'maxUncertaintyM', o.max_uncertainty_m, 'preferredAccuracyM', o.preferred_accuracy_m,
    'pinStatus', o.pin_status, 'pinMethod', o.pin_method, 'active', o.active, 'effectiveFrom', o.effective_from, 'effectiveTo', o.effective_to)
$$;
revoke all on function private.office_state(public.office_locations) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reading
-- ---------------------------------------------------------------------------
create or replace function public.office_locations_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_office_reader();
  return jsonb_build_object(
    'canManage', private.is_hr_leadership(),
    'me', auth.uid(),
    'geofenceMode', (select s.geofence_mode from public.attendance_settings s limit 1),
    'offices', coalesce((select jsonb_agg(private.office_json(o) order by o.active desc, o.code) from public.office_locations o), '[]'::jsonb));
end $$;
revoke all on function public.office_locations_list() from public, anon;
grant execute on function public.office_locations_list() to authenticated;

create or replace function public.office_location_history(p_office uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_office_reader();
  if not exists (select 1 from public.office_locations o where o.id = p_office) then
    raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'at', h.changed_at, 'note', h.note,
            'before', h.before, 'after', h.after,
            'by', case when h.changed_by is null then null else jsonb_build_object('id', h.changed_by,
                    'name', (select p.full_name from public.profiles p where p.id = h.changed_by)) end) order by h.id desc)
          from (select * from public.office_location_history x where x.office_id = p_office order by x.id desc limit 200) h), '[]'::jsonb);
end $$;
revoke all on function public.office_location_history(uuid) from public, anon;
grant execute on function public.office_location_history(uuid) to authenticated;

-- "Where am I compared with this office?" Writes nothing; the reading is returned to the caller only and not stored.
create or replace function public.office_location_test(p_office uuid, p_lat numeric, p_lng numeric, p_accuracy integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.office_locations;
  r record;
  d numeric;
begin
  perform private.require_office_reader();
  select * into o from public.office_locations x where x.id = p_office;
  if not found then raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001'; end if;
  if o.latitude is null then raise exception 'CONFLICT: This office has no map pin yet.' using errcode = 'P0001'; end if;
  if p_accuracy is null then raise exception 'VALIDATION_ERROR: The location accuracy is required.' using errcode = 'P0001'; end if;
  select * into r from private.office_reading(p_lat, p_lng, p_accuracy, true);
  d := private.geo_distance_m(o.latitude, o.longitude, r.latitude, r.longitude);
  return jsonb_build_object('officeId', o.id, 'distanceM', round(d), 'accuracyM', r.accuracy, 'radiusM', o.radius_m,
    'maxUncertaintyM', o.max_uncertainty_m, 'verdict', private.geofence_verdict(d, r.accuracy, o.radius_m, o.max_uncertainty_m));
end $$;
revoke all on function public.office_location_test(uuid, numeric, numeric, integer) from public, anon;
grant execute on function public.office_location_test(uuid, numeric, numeric, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Writing (HR Department Head, Super Admin)
-- ---------------------------------------------------------------------------
-- Adds an office (p_office null) or changes its details. The code cannot change once an office exists (later punches keep it).
-- Changing the radius or the uncertainty of a confirmed office sends the pin back for confirmation and switches the office off.
create or replace function public.office_location_save(p_office uuid, p_code text, p_name text, p_address text, p_kind text,
  p_radius_m integer, p_max_uncertainty_m integer, p_preferred_accuracy_m integer, p_effective_from date, p_effective_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_office_manager();
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_address text := btrim(coalesce(p_address, ''));
  v_kind text := coalesce(p_kind, 'OFFICE');
  v_radius integer := coalesce(p_radius_m, 100);
  v_unc integer := coalesce(p_max_uncertainty_m, 50);
  v_pref integer := coalesce(p_preferred_accuracy_m, least(30, coalesce(p_max_uncertainty_m, 50)));
  o public.office_locations;
  v_before jsonb;
  v_reset boolean;
begin
  if v_code !~ '^[A-Z][A-Z0-9_]{1,19}$' then
    raise exception 'VALIDATION_ERROR: The office code must be 2 to 20 capital letters, digits or _ and start with a letter (e.g. ULWE).' using errcode = 'P0001';
  end if;
  if char_length(v_name) not between 2 and 120 then raise exception 'VALIDATION_ERROR: Enter the office name (2 to 120 characters).' using errcode = 'P0001'; end if;
  if char_length(v_address) > 500 then raise exception 'VALIDATION_ERROR: The address can have at most 500 characters.' using errcode = 'P0001'; end if;
  if v_kind not in ('OFFICE', 'TEMPORARY') then raise exception 'VALIDATION_ERROR: Unknown kind of location.' using errcode = 'P0001'; end if;
  if v_radius not between 25 and 1000 then raise exception 'VALIDATION_ERROR: The radius must be between 25 and 1000 metres.' using errcode = 'P0001'; end if;
  if v_unc not between 10 and 200 then raise exception 'VALIDATION_ERROR: The largest accepted uncertainty must be between 10 and 200 metres.' using errcode = 'P0001'; end if;
  if v_pref not between 5 and 200 or v_pref > v_unc then
    raise exception 'VALIDATION_ERROR: The preferred accuracy must be between 5 metres and the largest accepted uncertainty.' using errcode = 'P0001';
  end if;
  if p_effective_from is not null and p_effective_to is not null and p_effective_to < p_effective_from then
    raise exception 'VALIDATION_ERROR: The end date must be on or after the start date.' using errcode = 'P0001';
  end if;

  if p_office is null then
    if exists (select 1 from public.office_locations x where x.code = v_code) then
      raise exception 'CONFLICT: An office with the code % already exists.', v_code using errcode = 'P0001';
    end if;
    insert into public.office_locations (code, name, address, kind, radius_m, max_uncertainty_m, preferred_accuracy_m, effective_from,
                                         effective_to, created_by, updated_by)
    values (v_code, v_name, v_address, v_kind, v_radius, v_unc, v_pref, p_effective_from, p_effective_to, me, me)
    returning * into o;
    perform private.office_log(o.id, 'CREATED', null, private.office_state(o), null);
    return private.office_json(o);
  end if;

  select * into o from public.office_locations x where x.id = p_office for update;
  if not found then raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001'; end if;
  if o.code <> v_code then raise exception 'VALIDATION_ERROR: The office code cannot be changed.' using errcode = 'P0001'; end if;
  v_before := private.office_state(o);
  v_reset := o.pin_status = 'VERIFIED' and (o.radius_m <> v_radius or o.max_uncertainty_m <> v_unc);
  update public.office_locations x set name = v_name, address = v_address, kind = v_kind, radius_m = v_radius, max_uncertainty_m = v_unc,
         preferred_accuracy_m = v_pref, effective_from = p_effective_from, effective_to = p_effective_to,
         pin_status = case when v_reset then 'PENDING_VERIFICATION' else x.pin_status end,
         verified_by = case when v_reset then null else x.verified_by end,
         verified_at = case when v_reset then null else x.verified_at end,
         verification_method = case when v_reset then null else x.verification_method end,
         verification_note = case when v_reset then null else x.verification_note end,
         verification_distance_m = case when v_reset then null else x.verification_distance_m end,
         verification_accuracy_m = case when v_reset then null else x.verification_accuracy_m end,
         active = case when v_reset then false else x.active end,
         updated_by = me, updated_at = now()
   where x.id = o.id returning * into o;
  if private.office_state(o) <> v_before then
    perform private.office_log(o.id, 'UPDATED', v_before, private.office_state(o),
      case when v_reset then 'The radius or uncertainty changed: the pin must be confirmed again.' end);
  end if;
  return private.office_json(o);
end $$;
revoke all on function public.office_location_save(uuid, text, text, text, text, integer, integer, integer, date, date) from public, anon;
grant execute on function public.office_location_save(uuid, text, text, text, text, integer, integer, integer, date, date) to authenticated;

-- Sets (or moves) the map pin. It then waits for a second person's confirmation and the office is switched off.
--   ON_SITE_CAPTURE: taken with a device at the office; the combined reading must be within 20 m.
--   MAP_ADJUSTED / PUBLIC_LISTING: placed on the map or taken from a listing; say where it came from (p_source).
create or replace function public.office_location_set_pin(p_office uuid, p_lat numeric, p_lng numeric, p_accuracy integer, p_method text, p_source text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_office_manager();
  o public.office_locations;
  r record;
  v_before jsonb;
  v_source text := nullif(btrim(coalesce(p_source, '')), '');
begin
  if p_method not in ('ON_SITE_CAPTURE', 'MAP_ADJUSTED', 'PUBLIC_LISTING') then
    raise exception 'VALIDATION_ERROR: Choose how the pin was set.' using errcode = 'P0001';
  end if;
  select * into r from private.office_reading(p_lat, p_lng, p_accuracy, true);
  if p_method = 'ON_SITE_CAPTURE' and (r.accuracy is null or r.accuracy > 20) then
    raise exception 'VALIDATION_ERROR: An on-site pin needs readings within 20 m (this one is within % m). Step outside or near a window and capture again.',
      coalesce(r.accuracy::text, '?') using errcode = 'P0001';
  end if;
  if p_method <> 'ON_SITE_CAPTURE' and char_length(coalesce(v_source, '')) < 5 then
    raise exception 'VALIDATION_ERROR: Say where this pin comes from (at least 5 characters), e.g. "moved to the building entrance on the map".' using errcode = 'P0001';
  end if;
  if char_length(coalesce(v_source, '')) > 500 then raise exception 'VALIDATION_ERROR: The note can have at most 500 characters.' using errcode = 'P0001'; end if;

  select * into o from public.office_locations x where x.id = p_office for update;
  if not found then raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001'; end if;
  -- the same pin again (a double click, a retry): nothing changes
  if o.latitude = r.latitude and o.longitude = r.longitude and o.pin_method is not distinct from p_method and o.pin_set_by is not distinct from me then
    return private.office_json(o);
  end if;
  v_before := private.office_state(o);
  update public.office_locations x set latitude = r.latitude, longitude = r.longitude, pin_accuracy_m = r.accuracy, pin_method = p_method,
         pin_source = v_source, pin_set_by = me, pin_set_at = now(), pin_status = 'PENDING_VERIFICATION',
         verified_by = null, verified_at = null, verification_method = null, verification_note = null, verification_distance_m = null,
         verification_accuracy_m = null, active = false, updated_by = me, updated_at = now()
   where x.id = o.id returning * into o;
  perform private.office_log(o.id, 'PIN_SET', v_before, private.office_state(o), v_source);
  return private.office_json(o);
end $$;
revoke all on function public.office_location_set_pin(uuid, numeric, numeric, integer, text, text) from public, anon;
grant execute on function public.office_location_set_pin(uuid, numeric, numeric, integer, text, text) to authenticated;

-- Confirms a pin. Never by the person who set it.
--   ON_SITE: with a reading taken now at the office, which must be WITHIN the radius (distance + accuracy <= radius, accuracy <= uncertainty).
--   MAP_REVIEW: checked on the map against the address; a note of at least 10 characters says how.
create or replace function public.office_location_verify(p_office uuid, p_method text, p_lat numeric, p_lng numeric, p_accuracy integer, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_office_manager();
  o public.office_locations;
  r record;
  d numeric;
  v_acc integer;
  v_verdict text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_before jsonb;
begin
  if p_method not in ('ON_SITE', 'MAP_REVIEW') then raise exception 'VALIDATION_ERROR: Choose how the pin was checked.' using errcode = 'P0001'; end if;
  if char_length(coalesce(v_note, '')) > 500 then raise exception 'VALIDATION_ERROR: The note can have at most 500 characters.' using errcode = 'P0001'; end if;
  select * into o from public.office_locations x where x.id = p_office for update;
  if not found then raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001'; end if;
  if o.pin_status = 'VERIFIED' then return private.office_json(o); end if;
  if o.pin_status = 'UNSET' then raise exception 'CONFLICT: Set the map pin before confirming it.' using errcode = 'P0001'; end if;
  if o.pin_set_by = me then
    raise exception 'FORBIDDEN: The person who set the pin cannot confirm it. Ask another authorised person.' using errcode = '42501';
  end if;
  if p_method = 'ON_SITE' then
    if p_accuracy is null then raise exception 'VALIDATION_ERROR: The location accuracy is required.' using errcode = 'P0001'; end if;
    select * into r from private.office_reading(p_lat, p_lng, p_accuracy, true);
    d := private.geo_distance_m(o.latitude, o.longitude, r.latitude, r.longitude);
    v_acc := r.accuracy;
    v_verdict := private.geofence_verdict(d, v_acc, o.radius_m, o.max_uncertainty_m);
    if v_verdict <> 'WITHIN' then
      raise exception 'VALIDATION_ERROR: Your reading is not inside the office radius (about % m from the pin, accuracy % m, radius % m). Move the pin, or try again near a window.',
        round(d), v_acc, o.radius_m using errcode = 'P0001';
    end if;
  elsif char_length(coalesce(v_note, '')) < 10 then
    raise exception 'VALIDATION_ERROR: Say how you checked the pin on the map (at least 10 characters).' using errcode = 'P0001';
  end if;
  v_before := private.office_state(o);
  update public.office_locations x set pin_status = 'VERIFIED', verified_by = me, verified_at = now(), verification_method = p_method,
         verification_note = v_note, verification_distance_m = round(d)::integer,
         verification_accuracy_m = v_acc, updated_by = me, updated_at = now()
   where x.id = o.id returning * into o;
  perform private.office_log(o.id, 'VERIFIED', v_before, private.office_state(o),
    coalesce(v_note, '') || case when p_method = 'ON_SITE' then format(' (on site: %s m from the pin, accuracy %s m)', round(d), v_acc) else '' end);
  return private.office_json(o);
end $$;
revoke all on function public.office_location_verify(uuid, text, numeric, numeric, integer, text) from public, anon;
grant execute on function public.office_location_verify(uuid, text, numeric, numeric, integer, text) to authenticated;

-- Switches an office on or off, with a reason. Only a confirmed pin can be switched on.
create or replace function public.office_location_set_active(p_office uuid, p_active boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_office_manager();
  o public.office_locations;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb;
begin
  if p_active is null then raise exception 'VALIDATION_ERROR: Choose on or off.' using errcode = 'P0001'; end if;
  if char_length(v_reason) not between 5 and 500 then raise exception 'VALIDATION_ERROR: Give a reason (5 to 500 characters).' using errcode = 'P0001'; end if;
  select * into o from public.office_locations x where x.id = p_office for update;
  if not found then raise exception 'NOT_FOUND: Office not found.' using errcode = 'P0001'; end if;
  if o.active = p_active then return private.office_json(o); end if;
  if p_active and o.pin_status <> 'VERIFIED' then
    raise exception 'CONFLICT: Confirm the map pin before switching the office on.' using errcode = 'P0001';
  end if;
  v_before := private.office_state(o);
  update public.office_locations x set active = p_active, updated_by = me, updated_at = now() where x.id = o.id returning * into o;
  perform private.office_log(o.id, case when p_active then 'ACTIVATED' else 'DEACTIVATED' end, v_before, private.office_state(o), v_reason);
  return private.office_json(o);
end $$;
revoke all on function public.office_location_set_active(uuid, boolean, text) from public, anon;
grant execute on function public.office_location_set_active(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The two offices. Pins from public listings, waiting for confirmation, switched off. An existing office is never overwritten.
-- ---------------------------------------------------------------------------
with seed (code, name, address, lat, lng, source) as (values
  ('ULWE', 'Amuwa Ulwe Head Office',
   'Office No. 1107, Shagun Insignia, Plot 195, Sector 19, above Reliance Trends, Ulwe, Navi Mumbai, Maharashtra 410206',
   18.975002::numeric, 73.028838::numeric,
   'Public listings (December 2026): Shagun Insignia project listing 18.975002, 73.028838; Reliance Digital in the same building 18.974774, 73.028695 (30 m apart). Confirm on site.'),
  ('PUNE', 'Digitree Pune Office',
   'Office No. 202, NV Business Centre, Somatane Phata, Pune, Maharashtra',
   18.703407::numeric, 73.686188::numeric,
   'Public listings (December 2026): two Justdial listings of NV Business Centre, 18.703407, 73.686188 and 18.703521, 73.686108 (15 m apart). Confirm on site.'))
insert into public.office_locations (code, name, address, kind, latitude, longitude, pin_status, pin_method, pin_source, pin_set_at, active)
select s.code, s.name, s.address, 'OFFICE', s.lat, s.lng, 'PENDING_VERIFICATION', 'PUBLIC_LISTING', s.source, now(), false from seed s
on conflict (code) do nothing;

insert into public.office_location_history (office_id, action, before, after, note)
select o.id, 'CREATED', null, private.office_state(o), 'Added by migration 20270411000100 from public listings; the pin must be confirmed before use.'
  from public.office_locations o
 where o.code in ('ULWE', 'PUNE') and not exists (select 1 from public.office_location_history h where h.office_id = o.id);
