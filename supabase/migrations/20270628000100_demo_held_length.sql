-- =============================================================================
-- Appointo: how long a completed demo really took (docs/APPOINTO_SLOTS.md). Run after 20270627000100.
--
-- Between Start Demo and End Demo is not the length of a meeting: End Demo is often pressed hours later. The Meeting Assistant measures the
-- meeting itself, and Google records it. Both are now used first, by the reports, the lists and the calendar entry. The tapped times stay
-- as they are (started_at, ended_at). Nothing is deleted; safe to run twice. The code works before it is run.
-- =============================================================================
alter table public.ba_demos add column if not exists held_until timestamptz;
alter table public.ba_demos add column if not exists held_seconds integer;
comment on column public.ba_demos.held_until is 'When a COMPLETED demo really ended (the Meeting Assistant, else Google''s record); null when nobody measured it. ended_at is when End Demo was pressed.';
comment on column public.ba_demos.held_seconds is 'The measured length of a COMPLETED demo: the Business Associate''s time in the meeting (the Meeting Assistant, else Google''s record); null when nobody measured it.';

create or replace function private.tg_ba_demos_held_at()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
  n public.demo_meeting_notes;
begin
  new.held_at := null; new.held_until := null; new.held_seconds := null;
  if new.status <> 'COMPLETED' then return new; end if;
  select * into s from public.meet_sessions x where x.demo_id = new.id and x.ba_id = new.assigned_to and x.scheduled_start = new.starts_at and x.meeting_status = 'COMPLETED' and x.joined_at is not null;
  select * into n from public.demo_meeting_notes x where x.demo_id = new.id;
  new.held_at := coalesce(s.joined_at, n.actual_start, new.started_at, new.starts_at);
  -- one source for both: never one record's start with another's end
  if s.id is not null and s.ended_at is not null and s.connected_seconds is not null then
    new.held_until := s.ended_at; new.held_seconds := s.connected_seconds;
  elsif s.id is null and n.actual_end is not null and n.duration_seconds is not null then
    new.held_until := n.actual_end; new.held_seconds := n.duration_seconds;
  end if;
  return new;
end $$;
drop trigger if exists ba_demos_held_at on public.ba_demos;
create trigger ba_demos_held_at before insert or update of status, started_at, starts_at, assigned_to, held_at, held_until, held_seconds on public.ba_demos
  for each row execute function private.tg_ba_demos_held_at();

drop trigger if exists demo_notes_held_at on public.demo_meeting_notes;
create trigger demo_notes_held_at after update of actual_start, actual_end, duration_seconds on public.demo_meeting_notes
  for each row when ((new.actual_start, new.actual_end, new.duration_seconds) is distinct from (old.actual_start, old.actual_end, old.duration_seconds)) execute function private.tg_demo_held_at_later();
drop trigger if exists meet_sessions_held_at on public.meet_sessions;
create trigger meet_sessions_held_at after update of joined_at, ended_at, connected_seconds, meeting_status on public.meet_sessions
  for each row when (new.meeting_status = 'COMPLETED' and (new.joined_at, new.ended_at, new.connected_seconds, new.meeting_status) is distinct from (old.joined_at, old.ended_at, old.connected_seconds, old.meeting_status))
  execute function private.tg_demo_held_at_later();

CREATE OR REPLACE FUNCTION private.ba_demo_live(p_people uuid[], p_from date, p_to date, p_client text DEFAULT NULL::text)
 RETURNS TABLE(demo_id uuid, ba_id uuid, demo_day date, held_at timestamp with time zone, was_held boolean, was_missed boolean, held_seconds integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (
    select d.id, d.assigned_to, d.contact_id, d.starts_at, (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date as d_day,
           coalesce(n.actual_start, d.held_at, d.started_at, d.starts_at) as d_at,
           -- the measured time in the meeting (Meeting Assistant, else Google); without it, Start to End as tapped in Appointo
           coalesce(d.held_seconds, n.duration_seconds, case when d.ended_at > d.started_at and d.ended_at - d.started_at < interval '8 hours'
                                             then extract(epoch from d.ended_at - d.started_at)::integer end) as secs
      from public.ba_demos d
      join public.ba_contacts c on c.id = d.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.demo_meeting_notes n on n.demo_id = d.id
     where d.assigned_to = any (p_people)
       and coalesce(d.held_at, d.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and (p_client is null or l.name ilike p_client or l.company ilike p_client)
       -- it took place: recorded as Completed, or Google's record shows the meeting (and nobody recorded that the client did not come)
       and (d.status = 'COMPLETED' or (d.status <> 'CANCELLED' and d.no_show is distinct from 'CLIENT' and n.actual_end is not null))
  ), u as (
    -- the same client booked twice for the same moment is one meeting: the one with a known length, else the first
    select x.*, row_number() over (partition by x.contact_id, x.starts_at order by x.secs is null, x.id) as copy from x)
  select u.id, u.assigned_to, u.d_day, u.d_at, true, false, u.secs from u where u.copy = 1
$function$;

CREATE OR REPLACE FUNCTION private.ba_demo_summary(p_ba uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('demosScheduled', x.total, 'demosConducted', x.done, 'durationSeconds', x.secs, 'demosMissed', x.missed,
      'proposalsSent', f.v -> 'proposalsSent', 'amountProposed', f.v -> 'amountProposed', 'amountReceived', f.v -> 'amountReceived', 'followUps', f.v -> 'followUps')
    from (select count(*) as total, count(*) filter (where d.status = 'COMPLETED') as done,
                 coalesce(sum(coalesce(d.held_seconds, n.duration_seconds)) filter (where d.status = 'COMPLETED'), 0) as secs,
                 count(*) filter (where d.status = 'CANCELLED' or (d.no_show is not null and d.status <> 'COMPLETED')) as missed
            from public.ba_demos d left join public.demo_meeting_notes n on n.demo_id = d.id
           where d.assigned_to = p_ba
             and coalesce(d.held_at, d.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata') x,
         (select private.perf_employee(p_ba, 'BUSINESS_ASSOCIATE', p_from, p_to) as v) f
$function$;

CREATE OR REPLACE FUNCTION private.demo_notes_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n public.demo_meeting_notes;
  c public.ba_contacts;
  l public.customers;
  v_link text;
  v_status text;
  v_note text;
  v_said text;
begin
  select * into n from public.demo_meeting_notes x where x.demo_id = d.id;
  select * into c from public.ba_contacts x where x.id = d.contact_id;
  select * into l from public.customers x where x.id = c.lead_id;
  if n.id is not null and d.mode <> 'IN_PERSON' then
    v_status := n.sync_status;
    v_note := coalesce(n.sync_error, case when n.auto_notes = 'FAILED' and n.original_text is null
      then 'Google did not switch on automatic notes' || coalesce(': ' || n.auto_notes_error, '.') || ' Start "Take notes for me" in the Meet yourself.' end);
  elsif d.starts_at > now() then
    v_status := 'SCHEDULED';
  elsif d.mode = 'IN_PERSON' then
    v_status := 'NOTES_UNAVAILABLE';
    v_note := 'In-person demo: Google Meet took no notes. Add them yourself.';
  else
    select m.meet_link into v_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id;
    if v_link ~* '^https://meet\.google\.com/' and d.starts_at > now() - interval '7 days' then
      v_status := 'SCHEDULED';
      v_note := 'Not checked with Google yet.';
    else
      v_status := 'NOTES_UNAVAILABLE';
      v_note := case when v_link ~* '^https://meet\.google\.com/' then 'This demo is older than the automatic notes. You can still add notes yourself.'
                     else 'This demo had no Google Meet link. Add the notes yourself.' end;
    end if;
  end if;
  -- (20270622000100) what the Business Associate wrote at End Demo, while there are no other notes
  v_said := case when n.original_text is null and n.edited is null and d.status = 'COMPLETED' then nullif(btrim(d.feedback), '') end;
  return jsonb_build_object(
    'demoId', d.id, 'contactId', c.id, 'leadId', c.lead_id, 'clientName', l.name, 'businessName', l.company,
    'service', (select s.name from public.crm_services s where s.code = d.service_code),
    'scheduledStart', d.starts_at, 'scheduledEnd', d.ends_at, 'mode', d.mode, 'demoStatus', d.status, 'demoStartedAt', d.started_at,
    -- what was measured: the same meeting for all three (held_seconds is only set then)
    'actualStart', case when d.held_seconds is not null then d.held_at else n.actual_start end, 'actualEnd', case when d.held_seconds is not null then d.held_until else n.actual_end end,
    'durationSeconds', coalesce(d.held_seconds, n.duration_seconds),
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'summary', coalesce(private.demo_notes_text(n, 'summary'), v_said), 'requirements', private.demo_notes_text(n, 'requirements'),
    'discussion', private.demo_notes_text(n, 'discussion'), 'actionItems', private.demo_notes_text(n, 'actionItems'),
    'followUp', private.demo_notes_text(n, 'followUp'),
    'nextFollowUp', c.next_follow_up, 'quotation', private.demo_notes_quotation(c.id, c.lead_id),
    'source', case when n.original_text is not null then 'GEMINI' when n.edited is not null or v_said is not null then 'MANUAL' end,
    'edited', n.edited is not null, 'documentUrl', n.document_url,
    'syncStatus', v_status, 'syncNote', v_note, 'lastSyncAt', n.last_sync_at, 'nextCheckAt', n.next_check_at, 'autoNotes', n.auto_notes);
end $function$;

CREATE OR REPLACE FUNCTION private.demo_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status,
    'serviceCode', d.service_code, 'service', (select c.name from public.crm_services c where c.code = d.service_code),
    'language', d.language, 'clientTimezone', d.client_timezone,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'interpreter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.interpreter_id),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.booked_by),
    'client', (select jsonb_build_object('id', cu.id, 'name', cu.name, 'company', cu.company) from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id)),
    'heldAt', d.held_at, 'heldUntil', d.held_until, 'startedAt', d.started_at, 'endedAt', d.ended_at, 'noShow', d.no_show, 'createdAt', d.created_at)
$function$;

CREATE OR REPLACE FUNCTION private.ba_demo_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'description', d.description, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'heldAt', d.held_at, 'endedAt', coalesce(d.held_until, d.ended_at),
    'mode', d.mode, 'location', d.location, 'meetingLink', d.meeting_link, 'assignedTo', d.assigned_to, 'assignee', (select p.full_name from public.profiles p where p.id = d.assigned_to),
    'internalNotes', d.internal_notes, 'status', d.status, 'rescheduleCount', d.reschedule_count, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes,
    'authorisedPersonAttended', d.authorised_person_attended,
    'client', (select l.name from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id),
    'company', (select l.company from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id))
$function$;

CREATE OR REPLACE FUNCTION private.mtg_mirror_ba_demo(new ba_demos)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c record;
  v_prev public.meetings;
  m public.meetings;
  v_kind text;
  -- held before its booked time: the meeting in the calendar stands where it took place, so the booked time is free there too
  v_early boolean := new.status = 'COMPLETED' and new.held_at is not null and new.ended_at is not null and new.ended_at < new.starts_at;
begin
  select coalesce(nullif(btrim(cu.email), ''), ba.profile ->> 'email') as email, coalesce(cu.name, cu.company) as name, cu.phone, cu.id as customer_id
    into c from public.ba_contacts ba left join public.customers cu on cu.id = ba.lead_id where ba.id = new.contact_id;
  select * into v_prev from public.meetings where source_type = 'ba_demo' and source_id = new.id;
  perform private.mtg_mirror('ba_demo', new.id, 'DEMO', new.title, new.description, new.assigned_to, new.created_by,
    case when v_early then new.held_at else new.starts_at end, case when v_early then least(greatest(coalesce(new.held_until, new.ended_at), new.held_at), new.held_at + interval '12 hours') else new.ends_at end,
    case new.mode when 'IN_PERSON' then 'IN_PERSON' else 'GOOGLE_MEET' end, new.location, new.meeting_link,
    case new.status when 'CANCELLED' then 'CANCELLED' when 'COMPLETED' then 'COMPLETED' else 'SCHEDULED' end,
    c.email, c.name, c.phone, null, c.customer_id);
  -- (20270430000100) the client's e-mail for this change (one per kind and meeting version: a repeat adds nothing)
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = new.id;
  if m.id is null then
    return;
  end if;
  v_kind := case
    when v_prev.id is null then case when m.status = 'SCHEDULED' and m.starts_at > now() then 'CONFIRMED' end
    when m.status = 'CANCELLED' and v_prev.status <> 'CANCELLED' then case when m.starts_at > now() then 'CANCELLED' end
    when m.status <> 'SCHEDULED' or m.starts_at <= now() then null
    when v_prev.status <> 'SCHEDULED' then 'CONFIRMED'
    when m.starts_at is distinct from v_prev.starts_at then 'RESCHEDULED'
    when m.host_id is distinct from v_prev.host_id then 'HOST_CHANGED'
  end;
  -- an event made before this migration on the booker's calendar still has the client as a Google guest: Google tells them (no second e-mail)
  if v_kind is not null and not (m.google_event_id is not null and m.google_owner_id is not null and m.google_owner_id <> m.host_id) then
    perform private.mtg_mail_client(m, v_kind);
  end if;
exception when others then
  -- the demo itself must never fail because of the calendar
  raise warning 'meeting mirror of demo % failed: %', new.id, sqlerrm;
end $function$;

CREATE OR REPLACE FUNCTION public.ba_availability_get(p_from date, p_to date, p_ba uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ba uuid := coalesce(p_ba, private.my_id());
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_ba is null or p_ba = private.my_id() then
    perform private.require_business_associate();
  elsif not private.demo_can_manage(p_ba) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'VALIDATION_ERROR: Choose a period of up to 62 days.' using errcode = 'P0001'; end if;
  v_tz := private.ba_tz(v_ba);
  v_from := p_from::timestamp at time zone v_tz;
  v_to := (p_to + 1)::timestamp at time zone v_tz;
  return jsonb_build_object(
    'baId', v_ba, 'name', (select full_name from public.profiles where id = v_ba), 'timezone', v_tz, 'editable', v_ba = private.my_id(),
    'from', p_from, 'to', p_to,
    'defaultHours', not exists (select 1 from public.meeting_availability a where a.host_id = v_ba),
    -- what applies while they have set nothing themselves (demo_settings)
    'defaults', (select jsonb_build_object('start', to_char(s.default_start, 'HH24:MI'), 'end', to_char(s.default_end, 'HH24:MI'), 'weekdays', to_jsonb(s.default_weekdays)) from public.demo_settings s where s.id),
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time)
                          from public.meeting_availability a where a.host_id = v_ba), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(private.ba_block_json(b) order by b.weekday nulls first, b.starts_at, b.start_time)
                          from public.ba_availability_blocks b where b.ba_id = v_ba
                           and ((b.starts_at is not null and b.starts_at < v_to and b.ends_at > v_from)
                                or (b.weekday is not null and (b.valid_until is null or b.valid_until >= p_from) and (b.valid_from is null or b.valid_from <= p_to)))), '[]'::jsonb),
    'demos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'startsAt', coalesce(d.held_at, d.starts_at),
                                'endsAt', case when d.held_at is null then d.ends_at else greatest(d.held_at + interval '5 minutes', coalesce(d.held_until, d.ended_at, d.held_at + (d.ends_at - d.starts_at))) end,
                                'status', d.status, 'title', d.title,
                                'client', coalesce(l.company, l.name), 'contactId', d.contact_id) order by coalesce(d.held_at, d.starts_at))
                         from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                        where d.assigned_to = v_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and coalesce(d.held_at, d.starts_at) < v_to
                          and case when d.held_at is null then d.ends_at > v_from else d.held_at >= v_from end), '[]'::jsonb),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'startsAt', m.starts_at, 'endsAt', m.ends_at, 'title', m.title) order by m.starts_at)
                            from public.meetings m where m.host_id = v_ba and m.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED')
                             and m.source_type is distinct from 'ba_demo' and m.starts_at < v_to and m.ends_at > v_from), '[]'::jsonb),
    'leave', coalesce((select jsonb_agg(jsonb_build_object('start', r.start_date, 'end', r.end_date) order by r.start_date)
                         from public.leave_requests r where r.employee_id = v_ba and r.status = 'APPROVED' and r.end_date >= p_from and r.start_date <= p_to), '[]'::jsonb),
    'holidays', coalesce((select jsonb_agg(h.day order by h.day) from public.office_holidays h where h.day between p_from and p_to), '[]'::jsonb),
    'demoMinutes', coalesce((select jsonb_agg(distinct coalesce(x.duration_minutes, 45)) from public.ba_product_skills s left join public.demo_product_settings x on x.service_code = s.service_code
                              where s.ba_id = v_ba and s.active), '[]'::jsonb));
end $function$;

-- the demos that are completed already
do $$ begin
  alter table public.ba_demos disable trigger ba_demos_meeting_mirror;
  update public.ba_demos set held_at = now() where status = 'COMPLETED' and held_seconds is null;
  alter table public.ba_demos enable trigger ba_demos_meeting_mirror;
end $$;
