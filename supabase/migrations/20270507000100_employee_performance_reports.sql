-- =============================================================================
-- Employee Performance reports (HR > Employee Performance): Telecaller, Business Associate and Sales Executive, by department and designation.
--
-- One read-only report function (public.perf_report) builds everything the screen and the PDFs show, from the data the CRM already keeps:
--   Crocodial  calls, connected calls, call duration (private.croc_call_summary, the figures of every Crocodial screen) and Hot leads
--              (crocodial_ext_leads.status = 'Hot', the status that already exists in Crocodial; nothing is created, "Interested" is not Hot)
--   Appointo   demos (ba_demos): one record however often it is rescheduled; the Telecaller's demos are those of the leads they handed over
--              (private.croc_demo_rows), a Business Associate's those they give
--   Sales Pipeline  leads assigned to a Business Associate (ba_contacts) and their daily follow-ups (ba_contact_events, kind CONTACT)
--   Field Visit     completed visits and the shops covered (lead_visits, field_lead_captures); a lead's ORIGINAL Sales Executive is
--                   field_visit_lead_routes.created_by (else field_lead_captures.created_by) and never changes when the lead moves to a
--                   Business Associate through Appointo
--   Proposals  ba_quotations: the latest SENT revision of each quotation number
--   Accounts   customer_payments with status VERIFIED (verified_at): what Accounts actually verified; pending, rejected and reversed are not money
--
-- Date rules (India days, both ends included; the period is at most 93 days, as for the Crocodial pages):
--   calls / duration / connected    Crocodial call time, in the person's Crocodial account time zone (private.croc_window)
--   Hot leads                       leads assigned to the person NOW whose status is Hot and whose latest Crocodial update (updated, else last
--                                   interaction, else created) is in the period. Crocodial stores the current status only, not when it became Hot
--   demos scheduled / given / total demo start time (starts_at); scheduled = not cancelled; given = completed; attempted = completed, or the
--                                   client did not attend (a Business Associate was there to give it)
--   leads (BA)                      ba_contacts.assigned_at;  follow-ups: distinct (lead, day) CONTACT events of the Business Associate
--   visits / shops                  visit_date of completed (or follow-up-required) visits; unique visits = distinct (shop, day); shops = distinct
--                                   shops visited or captured in the period
--   proposals / amount proposed     sent_at of the latest sent revision of each quotation number (a revision or a re-send is one proposal)
--   amount received                 verified_at of a VERIFIED payment
-- A number whose source cannot be read (a Crocodial user not mapped or not synchronised yet) is NULL ("not available"), never zero. A CRM figure
-- with nothing to count is a real zero.
-- Department totals add the people; the department's "each once" figures count a payment / proposal once even when it is credited to both a
-- Business Associate and a Sales Executive, so revenue is never double-counted.
--
-- Who: Super Admin (all); HR (every active non-Recruiter HR member: all; a Department HR: their department); Operations Head (assigned departments)
-- and Department Head (their department) through private.croc_can_view's scope rule; a Team Lead (their direct people); anyone (their own report).
-- The database decides; PDFs are drawn from this function's answer, so they follow the same rule.
-- Read-only. Safe to run twice. Run after 20270503000100_crocodial_hr_activity.sql.
-- =============================================================================

-- the designation of a profile for these reports (null: not one of the three)
create or replace function private.perf_designation(p_role text, p_sub text, p_division text)
returns text language sql immutable set search_path = '' as $$
  select case when p_sub = 'TELECALLER' then 'TELECALLER'
              when p_sub = 'BUSINESS_ASSOCIATE' then 'BUSINESS_ASSOCIATE'
              when p_sub is null and p_role = 'TEAM_MEMBER' and p_division = 'SALES' then 'SALES_EXECUTIVE' end
$$;

-- may the caller read this employee's performance (the CRM hierarchy, and HR within its scope)
create or replace function private.perf_visible(p_profile uuid, p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    private.croc_can_view(p_profile, private.base_department(p_department), 'SALES')
    or (select private.is_hr_leadership())
    or ((select private.department_hr_scope()) is not null
        and private.base_department((select private.department_hr_scope())) = private.base_department(p_department)))
$$;

-- the employees the caller may see, with the filters
create or replace function private.perf_roster(p_department uuid, p_designation text, p_profile uuid)
returns table (profile_id uuid, full_name text, designation text, department_id uuid, department_name text, team_name text)
language sql stable security definer set search_path = '' as $$
  select r.profile_id, r.full_name, r.designation, r.department_id, r.department_name, r.team_name
    from (
      select p.id as profile_id, p.full_name, private.perf_designation(p.role::text, p.sales_sub_role::text, t.division::text) as designation,
             p.department_id, d.name as department_name, t.name as team_name
        from public.profiles p
        join public.teams t on t.id = p.team_id
        join public.departments d on d.id = p.department_id
       where p.status = 'ACTIVE') r
   where r.designation is not null
     and (p_department is null or r.department_id = p_department)
     and (p_designation is null or r.designation = p_designation)
     and (p_profile is null or r.profile_id = p_profile)
     and private.perf_visible(r.profile_id, r.department_id)
$$;

-- the leads a Sales Executive originated in Field Visit (their original attribution, whoever owns the lead now)
create or replace function private.perf_se_leads(p_profiles uuid[])
returns table (lead_id uuid) language sql stable security definer set search_path = '' as $$
  select r.lead_id from public.field_visit_lead_routes r where r.created_by = any(p_profiles)
  union
  select c.lead_id from public.field_lead_captures c where c.created_by = any(p_profiles)
$$;

-- Crocodial figures of a person for the period: calls, connected, duration, Hot leads; { "available": false } when not readable
create or replace function private.perf_croc(p_profile uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  st record;
  pw record;
  v_c jsonb;
  v_hot integer;
begin
  select * into st from private.croc_person_state(p_profile);
  if not coalesce(st.o_enabled and st.o_available, false) then
    return jsonb_build_object('available', false);
  end if;
  select * into pw from private.croc_window(st.o_tz, p_from, p_to);
  v_c := private.croc_call_summary(p_profile, pw.o_start, pw.o_end);
  -- Hot leads: Crocodial's own status, once per lead (and once per phone number when a lead was entered twice)
  select count(distinct coalesce(private.croc_number_key(l.phone_number), l.connection_id::text || ':' || l.external_id::text)) into v_hot
    from public.crocodial_ext_leads l
    join public.crocodial_employee_mappings m on m.connection_id = l.connection_id and m.external_employee_id = l.assigned_to_ext
                                              and m.profile_id = p_profile and m.status = 'APPROVED' and m.ended_at is null
   where l.missing_since is null and lower(btrim(coalesce(l.status, ''))) = 'hot'
     and coalesce(l.external_updated_at, l.last_interaction_at, l.external_created_at) >= pw.o_start
     and coalesce(l.external_updated_at, l.last_interaction_at, l.external_created_at) < pw.o_end;
  return jsonb_build_object('available', true, 'calls', (v_c ->> 'made')::int, 'connected', (v_c ->> 'connected')::int,
                            'callSeconds', (v_c ->> 'talkSeconds')::int, 'hotLeads', v_hot);
end $$;

-- the latest SENT revision of each quotation number, with the person it is credited to and the lead it is about
create or replace function private.perf_proposals(p_start timestamptz, p_end timestamptz)
returns table (quotation_no text, total numeric, sent_by uuid, lead_id uuid)
language sql stable security definer set search_path = '' as $$
  select q.quotation_no, q.total, coalesce(q.sent_by, q.owner_id, q.created_by), coalesce(q.customer_id, c.lead_id)
    from (select distinct on (x.quotation_no) x.* from public.ba_quotations x where x.sent_at is not null order by x.quotation_no, x.revision desc) q
    left join public.ba_contacts c on c.id = q.contact_id
   where q.sent_at >= p_start and q.sent_at < p_end
$$;

-- one employee's figures: { key: number | null }
create or replace function private.perf_employee(p_profile uuid, p_designation text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_croc jsonb;
  v_scheduled integer;
  v_attempted integer;
  v_given integer;
  v_leads integer;
  v_followups integer;
  v_props integer;
  v_proposed numeric;
  v_received numeric;
  v_visits integer;
  v_shops integer;
  v_demos integer;
  v_set uuid[];
begin
  if p_designation = 'TELECALLER' then
    v_croc := private.perf_croc(p_profile, p_from, p_to);
    select count(*) filter (where d.status <> 'CANCELLED'),
           count(*) filter (where d.status = 'COMPLETED' or d.no_show = 'CLIENT')
      into v_scheduled, v_attempted
      from (select distinct r.id from private.croc_demo_rows(p_profile) r where r.starts_at >= v_start and r.starts_at < v_end) x
      join public.ba_demos d on d.id = x.id;
    return jsonb_build_object(
      'calls', case when (v_croc ->> 'available')::boolean then v_croc -> 'calls' end,
      'callSeconds', case when (v_croc ->> 'available')::boolean then v_croc -> 'callSeconds' end,
      'hotLeads', case when (v_croc ->> 'available')::boolean then v_croc -> 'hotLeads' end,
      'demosScheduled', v_scheduled, 'demosAttempted', v_attempted);
  elsif p_designation = 'BUSINESS_ASSOCIATE' then
    v_croc := private.perf_croc(p_profile, p_from, p_to);
    select count(distinct c.lead_id) into v_leads from public.ba_contacts c where c.assigned_to = p_profile and c.assigned_at >= v_start and c.assigned_at < v_end;
    select count(distinct d.id) into v_given from public.ba_demos d where d.assigned_to = p_profile and d.status = 'COMPLETED' and d.starts_at >= v_start and d.starts_at < v_end;
    select count(distinct (e.contact_id, (e.created_at at time zone 'Asia/Kolkata')::date)) into v_followups
      from public.ba_contact_events e where e.actor_id = p_profile and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end;
    select count(*), coalesce(sum(x.total), 0) into v_props, v_proposed from private.perf_proposals(v_start, v_end) x where x.sent_by = p_profile;
    select coalesce(sum(y.amount), 0) into v_received
      from (select distinct pay.id, pay.amount from public.customer_payments pay
              join public.ba_contacts c on c.lead_id = pay.customer_id and c.assigned_to = p_profile
             where pay.status = 'VERIFIED' and pay.verified_at >= v_start and pay.verified_at < v_end) y;
    return jsonb_build_object(
      'connectedCalls', case when (v_croc ->> 'available')::boolean then v_croc -> 'connected' end,
      'leads', v_leads,
      'callSeconds', case when (v_croc ->> 'available')::boolean then v_croc -> 'callSeconds' end,
      'demosGiven', v_given, 'proposalsSent', v_props, 'followUps', v_followups, 'amountProposed', v_proposed, 'amountReceived', v_received);
  else
    v_set := coalesce((select array_agg(s.lead_id) from private.perf_se_leads(array[p_profile]) s), '{}');
    select count(distinct (v.lead_id, v.visit_date)) into v_visits
      from public.lead_visits v where v.employee_id = p_profile and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED') and v.visit_date between p_from and p_to;
    select count(distinct l) into v_shops from (
      select v.lead_id as l from public.lead_visits v where v.employee_id = p_profile and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED') and v.visit_date between p_from and p_to
      union all
      select c.lead_id from public.field_lead_captures c where c.created_by = p_profile and c.created_at >= v_start and c.created_at < v_end) z;
    select count(distinct d.id) into v_demos
      from public.ba_contacts c join public.ba_demos d on d.contact_id = c.id
     where c.lead_id = any(v_set) and d.status <> 'CANCELLED' and d.starts_at >= v_start and d.starts_at < v_end;
    select count(*), coalesce(sum(x.total), 0) into v_props, v_proposed from private.perf_proposals(v_start, v_end) x where x.lead_id = any(v_set);
    select coalesce(sum(y.amount), 0) into v_received
      from (select distinct pay.id, pay.amount from public.customer_payments pay
             where pay.customer_id = any(v_set) and pay.status = 'VERIFIED' and pay.verified_at >= v_start and pay.verified_at < v_end) y;
    return jsonb_build_object('uniqueVisits', v_visits, 'demos', v_demos, 'shopsCovered', v_shops, 'proposalsSent', v_props,
                              'amountProposed', v_proposed, 'amountReceived', v_received);
  end if;
end $$;

-- A department's proposals and money, each counted ONCE even when credited to both a Business Associate and a Sales Executive
create or replace function private.perf_department_once(p_people uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_leads uuid[];
  v_props integer;
  v_proposed numeric;
  v_received numeric;
begin
  select coalesce(array_agg(x.l), '{}') into v_leads from (
    select c.lead_id as l from public.ba_contacts c where c.assigned_to = any(p_people)
    union select s.lead_id from private.perf_se_leads(p_people) s) x;
  select count(*), coalesce(sum(q.total), 0) into v_props, v_proposed from private.perf_proposals(v_start, v_end) q where q.lead_id = any(v_leads) or q.sent_by = any(p_people);
  select coalesce(sum(y.amount), 0) into v_received
    from (select distinct pay.id, pay.amount from public.customer_payments pay
           where pay.customer_id = any(v_leads) and pay.status = 'VERIFIED' and pay.verified_at >= v_start and pay.verified_at < v_end) y;
  return jsonb_build_object('proposalsSent', v_props, 'amountProposed', v_proposed, 'amountReceived', v_received);
end $$;

revoke all on function private.perf_designation(text, text, text) from public, anon, authenticated;
revoke all on function private.perf_visible(uuid, uuid) from public, anon, authenticated;
revoke all on function private.perf_roster(uuid, text, uuid) from public, anon, authenticated;
revoke all on function private.perf_se_leads(uuid[]) from public, anon, authenticated;
revoke all on function private.perf_croc(uuid, date, date) from public, anon, authenticated;
revoke all on function private.perf_proposals(timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function private.perf_employee(uuid, text, date, date) from public, anon, authenticated;
revoke all on function private.perf_department_once(uuid[], date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The report: one section per (department, designation), each with its employees and totals, and per department the figures counted once
-- ---------------------------------------------------------------------------
create or replace function public.perf_report(p_from date default null, p_to date default null, p_department uuid default null, p_designation text default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  w record;
  r record;
  v_people jsonb := '[]'::jsonb;
  v_ids jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_designation is not null and p_designation not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate or Sales Executive.' using errcode = '22023';
  end if;
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);

  for r in select * from private.perf_roster(p_department, p_designation, p_profile) loop
    v_people := v_people || jsonb_build_object('profileId', r.profile_id, 'name', r.full_name, 'designation', r.designation, 'departmentId', r.department_id,
      'departmentName', r.department_name, 'teamName', r.team_name, 'metrics', private.perf_employee(r.profile_id, r.designation, w.o_from, w.o_to));
    v_ids := jsonb_set(v_ids, array[r.department_id::text], coalesce(v_ids -> r.department_id::text, '[]'::jsonb) || to_jsonb(r.profile_id::text), true);
  end loop;

  return (
    with ppl as (select x, x ->> 'departmentId' as did, x ->> 'designation' as des from jsonb_array_elements(v_people) x),
    tot as (
      select did, des, k, case when count(v) = 0 then null else sum(v) end as t, count(*) filter (where v is null) as missing
        from (select did, des, k, (x -> 'metrics' ->> k)::numeric as v from ppl, jsonb_object_keys(x -> 'metrics') k) q group by did, des, k),
    sec as (select did, des, max(x ->> 'departmentName') as dname, count(*) as n from ppl group by did, des)
    select jsonb_build_object(
      'from', w.o_from, 'to', w.o_to, 'timezone', 'Asia/Kolkata', 'generatedAt', now(),
      'filters', jsonb_build_object('departmentId', p_department, 'designation', p_designation, 'profileId', p_profile),
      'caller', jsonb_build_object('id', me.id, 'name', me.full_name),
      'hasData', exists (select 1 from sec),
      'sections', coalesce((select jsonb_agg(jsonb_build_object(
          'departmentId', did, 'departmentName', dname, 'designation', des, 'employeeCount', n,
          'employees', (select jsonb_agg(p2.x order by p2.x ->> 'name') from ppl p2 where p2.did = sec.did and p2.des = sec.des),
          'totals', (select jsonb_object_agg(t.k, t.t) from tot t where t.did = sec.did and t.des = sec.des),
          'unavailable', (select jsonb_object_agg(t.k, t.missing) from tot t where t.did = sec.did and t.des = sec.des)
        ) order by dname, case des when 'TELECALLER' then 1 when 'BUSINESS_ASSOCIATE' then 2 else 3 end) from sec), '[]'::jsonb),
      'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', d.did, 'departmentName', d.dname,
          'once', private.perf_department_once(array(select jsonb_array_elements_text(v_ids -> d.did)::uuid), w.o_from, w.o_to)) order by d.dname)
        from (select did, max(dname) as dname from sec group by did) d), '[]'::jsonb))
  );
end $$;

-- The filter choices: every employee the caller may see (the screen narrows department > designation > employee from this)
create or replace function public.perf_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select * from private.perf_roster(null, null, null))
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id, 'designation', designation) order by full_name) from r), '[]'::jsonb))
  );
end $$;

-- may the caller open HR's Employee Performance page (the sidebar entry)
create or replace function public.perf_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('hr', coalesce(private.croc_hr_can_read(), false))
$$;

revoke all on function public.perf_report(date, date, uuid, text, uuid) from public, anon;
revoke all on function public.perf_options() from public, anon;
revoke all on function public.perf_access() from public, anon;
grant execute on function public.perf_report(date, date, uuid, text, uuid) to authenticated;
grant execute on function public.perf_options() to authenticated;
grant execute on function public.perf_access() to authenticated;

notify pgrst, 'reload schema';
