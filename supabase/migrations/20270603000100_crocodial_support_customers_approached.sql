-- =============================================================================
-- Crocodial Activity for Support: "Customers Approached".
--
-- HR > Crocodial Activity shows Support employees the standard Crocodial figures plus Total Incoming Calls, Total Outgoing Calls, Total Call Duration and
-- Customers Approached. All but the last already exist. Customers Approached = the different CRM customers behind the person's outgoing and incoming calls
-- in the period: the call's Crocodial lead, linked to a customer by the existing lead reconciliation (public.crocodial_crm_lead_links, 20270304000100).
-- A customer called ten times is one; it is kept apart from Unique Numbers (phone numbers). It is null (shown as N/A, never 0) when the person's data was
-- not read or when no lead of their Crocodial account is linked to the CRM (lead linking not in use there).
--
--   private.croc_report_core(...)   as 20270602000100 (same signature, same checks, same answer), plus calls.customersApproached for each person and
--                                   totals.customersApproached for each section (each customer once across the section). The data hash is unchanged, so a
--                                   report already sent is still recognised as sent.
--
-- Every report that reads the core (HR's activity, the employee view and its PDFs, the heads' report) gets the figure; only the Support screens show it.
-- Read-only. Nothing is deleted. Safe to run twice. The code works before this runs (the figure reads N/A) and the old code ignores the new key.
-- =============================================================================

create or replace function private.croc_report_core(p_from date, p_to date, p_department uuid, p_division text, p_designation text, p_profile uuid, p_caller jsonb, p_job_role text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  w record;
  pw record;
  st record;
  r record;
  v_c jsonb;
  v_f jsonb;
  v_avail boolean;
  v_people jsonb := '[]'::jsonb;
  v_numbers jsonb := '{}'::jsonb;
  v_sk text;
  v_keys jsonb;
  v_last timestamptz;
  v_customers jsonb := '{}'::jsonb;
  v_cust jsonb;
  v_linked boolean;
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_division is not null and p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  if p_designation is not null and p_designation not in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose Department Head, Team Lead or Team Member.' using errcode = '22023';
  end if;
  if p_job_role is not null and p_job_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate or Sales Executive.' using errcode = '22023';
  end if;
  -- the reporting period, in India's calendar (the days the screens send are India days)
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);

  for r in select * from private.croc_report_roster(p_department, p_division, p_designation, p_profile, p_job_role) loop
    -- connected (an approved mapping, switched on), synced, stale and the account's time zone: as public.croc_activity reads them
    select * into st from private.croc_person_state(r.profile_id);
    v_avail := coalesce(st.o_enabled and st.o_available, false);
    v_sk := r.department_id::text || ':' || r.division;
    v_c := null;
    v_f := null;
    v_last := null;
    v_cust := null;
    if v_avail then
      -- the person's days in their own account's time zone, both ends included (private.croc_window)
      select * into pw from private.croc_window(st.o_tz, w.o_from, w.o_to);
      v_c := private.croc_call_summary(r.profile_id, pw.o_start, pw.o_end);
      v_f := private.croc_report_followups(r.profile_id, pw.o_start, pw.o_end);
      -- the phone numbers this person called, once each, for the section's unique count
      -- and the time of the person's latest call of any kind in the period (the "activity date" HR sees), in the same pass
      -- and (20270603000100) the CRM customers behind the person's outgoing and incoming calls: the Crocodial lead of the call, linked to a customer by the
      -- existing lead reconciliation (crocodial_crm_lead_links), each customer once however many times they were called
      select coalesce(jsonb_agg(distinct k) filter (where k is not null), '[]'::jsonb), max(at), coalesce(jsonb_agg(distinct cu) filter (where cu is not null), '[]'::jsonb)
        into v_keys, v_last, v_cust
        from (select case when x.call_type = 'outgoing' then private.croc_number_key(x.phone_number) end as k, x.call_at as at,
                     case when x.call_type in ('outgoing', 'incoming') then lk.customer_id end as cu
                from private.croc_person_calls(r.profile_id, pw.o_start, pw.o_end) x
                left join public.crocodial_crm_lead_links lk on lk.connection_id = x.connection_id and lk.external_lead_id = x.lead_ext and lk.customer_id is not null) q;
      v_numbers := jsonb_set(v_numbers, array[v_sk], coalesce(v_numbers -> v_sk, '[]'::jsonb) || v_keys, true);
      -- no Crocodial lead of the person's account linked to the CRM at all (lead linking not in use there): not available, never 0
      select exists (select 1 from public.crocodial_employee_mappings m join public.crocodial_crm_lead_links lk on lk.connection_id = m.connection_id
                      where m.profile_id = r.profile_id and m.status in ('APPROVED', 'REVOKED') and lk.status in ('LINKED', 'PROTECTED')) into v_linked;
      if v_linked then
        v_customers := jsonb_set(v_customers, array[v_sk], coalesce(v_customers -> v_sk, '[]'::jsonb) || v_cust, true);
      else
        v_cust := null;
      end if;
    end if;
    v_people := v_people || jsonb_build_object(
      'profileId', r.profile_id, 'name', r.full_name, 'role', r.role, 'designation', private.croc_report_designation(r.role, r.is_oh),
      'roleDetail', private.croc_report_role_detail(r.sales_sub_role), 'jobRole', r.job_role, 'teamName', r.team_name, 'timezone', coalesce(st.o_tz, r.tz),
      'departmentId', r.department_id, 'departmentName', r.department_name, 'division', r.division,
      'available', v_avail, 'stale', coalesce(st.o_stale, true), 'lastSyncAt', st.o_last_ok, 'lastActivityAt', v_last,
      'calls', case when v_avail then jsonb_build_object(
          'made', (v_c ->> 'made')::int, 'connected', (v_c ->> 'connected')::int, 'notConnected', (v_c ->> 'notConnected')::int,
          -- an outgoing call whose "connected" Crocodial left empty is in neither column: shown, so made = connected + not connected + unknown
          'unknownStatus', (v_c ->> 'made')::int - (v_c ->> 'connected')::int - (v_c ->> 'notConnected')::int,
          'connectRate', v_c -> 'connectRate', 'talkSeconds', (v_c ->> 'talkSeconds')::int, 'uniqueNumbers', (v_c ->> 'uniqueNumbers')::int,
          'incoming', (v_c ->> 'incoming')::int, 'missed', (v_c ->> 'missed')::int,
          'customersApproached', case when v_cust is not null then jsonb_array_length(v_cust) end) end,
      'followups', case when v_avail then jsonb_build_object(
          'scheduled', (v_f ->> 'scheduled')::int, 'completed', (v_f ->> 'completed')::int,
          'pending', greatest((v_f ->> 'scheduled')::int - (v_f ->> 'completed')::int, 0),
          'overdue', (v_f ->> 'overdue')::int, 'completionRate', v_f -> 'completionRate') end);
  end loop;

  return (
    with ppl as (
      select x, x ->> 'departmentId' as did, x ->> 'division' as dv, (x ->> 'available')::boolean as ok,
             case x ->> 'role' when 'DEPARTMENT_HEAD' then 1 when 'TEAM_HEAD' then 2 else 3 end as rnk
        from jsonb_array_elements(v_people) x),
    sec as (
      select did, dv, max(x ->> 'departmentName') as dname, count(*) as n, count(*) filter (where not ok) as unavailable,
             coalesce(bool_or((x ->> 'stale')::boolean), false) as any_stale,
             min((x ->> 'lastSyncAt')::timestamptz) filter (where ok) as last_sync,
             count(distinct x ->> 'timezone') > 1 as tz_mixed, min(x ->> 'timezone') as tz,
             coalesce(sum((x -> 'calls' ->> 'made')::int) filter (where ok), 0) as made,
             coalesce(sum((x -> 'calls' ->> 'connected')::int) filter (where ok), 0) as connected,
             coalesce(sum((x -> 'calls' ->> 'notConnected')::int) filter (where ok), 0) as not_connected,
             coalesce(sum((x -> 'calls' ->> 'unknownStatus')::int) filter (where ok), 0) as unknown_status,
             coalesce(sum((x -> 'calls' ->> 'talkSeconds')::int) filter (where ok), 0) as talk,
             coalesce(sum((x -> 'calls' ->> 'incoming')::int) filter (where ok), 0) as incoming,
             coalesce(sum((x -> 'calls' ->> 'missed')::int) filter (where ok), 0) as missed,
             coalesce(sum((x -> 'followups' ->> 'scheduled')::int) filter (where ok), 0) as f_scheduled,
             coalesce(sum((x -> 'followups' ->> 'completed')::int) filter (where ok), 0) as f_completed,
             coalesce(sum((x -> 'followups' ->> 'pending')::int) filter (where ok), 0) as f_pending,
             coalesce(sum((x -> 'followups' ->> 'overdue')::int) filter (where ok), 0) as f_overdue,
             (select count(distinct k) from jsonb_array_elements_text(coalesce(v_numbers -> (did || ':' || dv), '[]'::jsonb)) k) as unique_numbers,
             -- each customer once across the section; null when nobody in it has the figure
             case when bool_or(x -> 'calls' ->> 'customersApproached' is not null) filter (where ok)
                  then (select count(distinct k) from jsonb_array_elements_text(coalesce(v_customers -> (did || ':' || dv), '[]'::jsonb)) k) end as customers_approached,
             -- the figures behind the section, without anything that moves with the clock: the same hash = the same report
             md5(string_agg(concat_ws('|', x ->> 'profileId', x ->> 'available', x -> 'calls' ->> 'made', x -> 'calls' ->> 'connected', x -> 'calls' ->> 'notConnected',
                                      x -> 'calls' ->> 'talkSeconds', x -> 'calls' ->> 'uniqueNumbers', x -> 'followups' ->> 'scheduled', x -> 'followups' ->> 'completed'),
                            ';' order by x ->> 'profileId')) as hash
        from ppl group by did, dv),
    sec2 as (
      select sec.*, private.croc_report_key(did::uuid, dv, w.o_from, w.o_to, p_designation, p_profile, hash) as dkey from sec)
    select jsonb_build_object(
      'from', w.o_from, 'to', w.o_to, 'timezone', 'Asia/Kolkata', 'generatedAt', now(),
      'filters', jsonb_build_object('departmentId', p_department, 'division', p_division, 'designation', p_designation, 'jobRole', p_job_role, 'profileId', p_profile),
      'caller', p_caller,
      'hasData', exists (select 1 from sec2),
      'sections', coalesce((select jsonb_agg(jsonb_build_object(
          'departmentId', did, 'departmentName', dname, 'division', dv,
          'connectedEmployees', n, 'unavailable', unavailable, 'anyStale', any_stale, 'lastSyncAt', last_sync, 'timezone', tz, 'timezoneMixed', tz_mixed,
          'dataHash', hash,
          'totals', jsonb_build_object(
            'made', made, 'connected', connected, 'notConnected', not_connected, 'unknownStatus', unknown_status,
            'connectRate', case when made > 0 then round(100.0 * connected / made, 1) end,
            'talkSeconds', talk, 'uniqueNumbers', unique_numbers, 'incoming', incoming, 'missed', missed, 'customersApproached', customers_approached,
            'followupsScheduled', f_scheduled, 'followupsCompleted', f_completed, 'followupsPending', f_pending, 'followupsOverdue', f_overdue),
          'people', (select jsonb_agg(p2.x order by p2.rnk, p2.x ->> 'name') from ppl p2 where p2.did = sec2.did and p2.dv = sec2.dv),
          'alreadySent', (select jsonb_build_object('id', a.id, 'sentAt', a.submitted_at) from public.croc_activity_reports a
                           where a.submitted_by = v_me and a.dedupe_key = sec2.dkey)
        ) order by dname, dv) from sec2), '[]'::jsonb)
    )
  );
end $$;
revoke all on function private.croc_report_core(date, date, uuid, text, text, uuid, jsonb, text) from public, anon, authenticated;
