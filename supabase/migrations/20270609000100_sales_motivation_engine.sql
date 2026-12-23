-- =============================================================================
-- Sales Motivation, stage 2: the engine (docs/SALES_MOTIVATION.md, docs/SALES_MOTIVATION_ARCHITECTURE.md)
--
--  Turns real CRM activity into points and notices, for the people stage 1 made eligible, and only while the Managing Director has switched the system on
--  (sales_motivation_settings.enabled, off by default): while it is off every function below returns at once and writes nothing.
--
--  The sources (nothing in them is changed; every number is read from the table that owns it):
--    * Telecaller calls: crocodial_ext_calls through the approved Crocodial mappings (the same attribution private.tc_calls uses); the daily call target is
--      the existing telecaller_targets row (private.tc_target_for). Calls arrive with the Crocodial sync, so call notices are as fresh as the last sync.
--    * Demos: ba_demos. A demo counts only when COMPLETED, the authorised person attended and it is not a no-show: the rule the incentives use.
--    * Qualified lead (Telecaller): the lead is handed over to a Business Associate (a ba_contacts row with the Telecaller on it).
--    * Conversion: a lead Sales acquired becomes onboarding or a customer (customers.lifecycle_stage; the Won rule of the pipeline). Credited to the owner
--      and to the Telecaller the lead came from.
--    * Follow-ups: Telecaller = Crocodial follow-ups planned for the day and marked done; Business Associate / Sales Executive = a lead pitch entry with a
--      follow-up date that day, answered by a later pitch entry with a real note (at least 10 characters).
--    * Monthly revenue (Sales Executive / any role with a REVENUE target): deal_amount of the customers the person owns that became customers this month.
--
--  Real time: AFTER triggers on ba_demos, ba_contacts and customers (only when the lifecycle changes) award, reverse and notify. A failure in them never blocks
--  the booking, the hand-over or the payment: it is written to the audit log (SM_ERROR), as the incentives do.
--  Scheduled: public.sales_motivation_run(now), service_role only, called from the 5-minute run: the call milestones of Telecallers with new calls and the
--  follow-up check of people who have follow-ups today. Idempotent: every award and notice has a dedupe key that includes the person and the India day.
--
-- Needs 20270608000100_sales_motivation_foundation.sql. Safe to run twice. Nothing is deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Stage 1 writers, refined: an activity that was awarded and reversed can be awarded again when it becomes valid again
--    (a demo wrongly marked no-show and then corrected). The standing award of an activity is its newest award that is not reversed; a new award
--    of a reversed activity is stored under "<key>#<n>", so the ledger keeps every step and the unique key still stops a double award.
-- ---------------------------------------------------------------------------
create or replace function private.sm_award(p_profile uuid, p_rule text, p_day date, p_source_type text, p_source_ref text, p_dedupe text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p_profile);
  r public.sales_motivation_rules;
  v_id uuid;
  v_standing integer;
  v_total integer;
begin
  if v_role is null or not (select enabled from private.sm_settings()) then return null; end if;
  select * into r from public.sales_motivation_rules where code = p_rule and active and v_role = any (sales_roles) and points > 0;
  if not found or p_day is null or p_dedupe is null then return null; end if;
  select count(*) filter (where not exists (select 1 from public.sales_motivation_points z where z.reverses_id = x.id)), count(*)
    into v_standing, v_total
    from public.sales_motivation_points x
   where x.points > 0 and (x.dedupe_key = p_dedupe or left(x.dedupe_key, length(p_dedupe) + 1) = p_dedupe || '#');
  if v_standing > 0 then return null; end if;      -- this activity already has its points
  -- awards of this rule that are still standing today (a reversed one frees its place)
  if (select count(*) from public.sales_motivation_points x
       where x.profile_id = p_profile and x.rule_code = r.code and x.day = p_day and x.points > 0
         and not exists (select 1 from public.sales_motivation_points z where z.reverses_id = x.id)) >= r.max_awards_per_day then
    return null;
  end if;
  insert into public.sales_motivation_points (profile_id, rule_code, day, points, reason, source_type, source_ref, dedupe_key)
  values (p_profile, r.code, p_day, r.points, left(coalesce(p_reason, r.name), 300), p_source_type, left(p_source_ref, 120),
          case when v_total = 0 then p_dedupe else p_dedupe || '#' || v_total end)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.sm_award(uuid, text, date, text, text, text, text) from public, anon, authenticated;

create or replace function private.sm_reverse(p_dedupe text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.sales_motivation_points;
  v_id uuid;
begin
  select x.* into o from public.sales_motivation_points x
   where x.points > 0 and (x.dedupe_key = p_dedupe or left(x.dedupe_key, length(p_dedupe) + 1) = p_dedupe || '#')
     and not exists (select 1 from public.sales_motivation_points z where z.reverses_id = x.id)
   order by x.created_at desc limit 1;
  if not found then return null; end if;
  insert into public.sales_motivation_points (profile_id, rule_code, day, points, reason, source_type, source_ref, dedupe_key, reverses_id)
  values (o.profile_id, o.rule_code, o.day, -o.points, left(coalesce(p_reason, 'Reversed: the activity is no longer valid'), 300), o.source_type, o.source_ref,
          'REV:' || o.dedupe_key, o.id)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.sm_reverse(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Facts (private, read-only, India days)
-- ---------------------------------------------------------------------------
-- outgoing, connected and "successful" (connected and at least the configured talk time) calls of a Telecaller on one India day
create or replace function private.sm_calls(p uuid, p_day date)
returns table (outgoing integer, connected integer, successful integer)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where c.call_type = 'outgoing')::int,
         count(*) filter (where c.call_type = 'outgoing' and c.connected is true)::int,
         count(*) filter (where c.call_type = 'outgoing' and c.connected is true
                            and coalesce(c.duration_seconds, 0) >= (select s.successful_call_seconds from private.sm_settings() s))::int
    from (select distinct m.connection_id, m.external_employee_id from public.crocodial_employee_mappings m
           where m.profile_id = p and m.status in ('APPROVED', 'REVOKED')) m
    join public.crocodial_ext_calls c on c.connection_id = m.connection_id and c.called_by_ext = m.external_employee_id
   where c.call_at >= (p_day::timestamp at time zone 'Asia/Kolkata') and c.call_at < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata')
     and c.missing_since is null
     and private.croc_person_at(c.connection_id, c.called_by_ext, c.call_at) = p
$$;
revoke all on function private.sm_calls(uuid, date) from public, anon, authenticated;

-- the Telecaller's follow-ups that were planned for the day in Crocodial, and how many are done
create or replace function private.sm_croc_follow_ups(p uuid, p_day date)
returns table (planned integer, done integer)
language sql stable security definer set search_path = '' as $$
  select count(*)::int, count(*) filter (where f.done is true)::int
    from (select distinct m.connection_id, m.external_employee_id from public.crocodial_employee_mappings m
           where m.profile_id = p and m.status = 'APPROVED') m
    join public.crocodial_ext_followups f on f.connection_id = m.connection_id and f.created_by_ext = m.external_employee_id
   where f.missing_since is null
     and f.scheduled_at >= (p_day::timestamp at time zone 'Asia/Kolkata') and f.scheduled_at < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata')
$$;
revoke all on function private.sm_croc_follow_ups(uuid, date) from public, anon, authenticated;

-- the follow-ups an owner planned for the day on their open leads, and how many were answered by a later pitch entry with a real note
create or replace function private.sm_pitch_follow_ups(p uuid, p_day date)
returns table (planned integer, done integer)
language sql stable security definer set search_path = '' as $$
  select count(*)::int,
         count(*) filter (where exists (select 1 from public.lead_pitch_history n
                                         where n.customer_id = h.customer_id and n.created_at > h.created_at
                                           and length(btrim(coalesce(n.customer_response, ''))) >= 10))::int
    from public.lead_pitch_history h
    join public.customers c on c.id = h.customer_id
   where c.owner_id = p and c.lifecycle_stage in ('LEAD', 'POTENTIAL')
     and h.follow_up_at >= (p_day::timestamp at time zone 'Asia/Kolkata') and h.follow_up_at < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata')
$$;
revoke all on function private.sm_pitch_follow_ups(uuid, date) from public, anon, authenticated;
create index if not exists lead_pitch_history_follow_up_idx on public.lead_pitch_history (follow_up_at) where follow_up_at is not null;

-- valid demos of a person on one India day (completed, the authorised person attended, not a no-show)
create or replace function private.sm_demos(p uuid, p_day date)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ba_demos d
   where d.assigned_to = p and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
     and d.starts_at >= (p_day::timestamp at time zone 'Asia/Kolkata') and d.starts_at < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata')
$$;
revoke all on function private.sm_demos(uuid, date) from public, anon, authenticated;

create or replace function private.sm_rule_points(p_code text)
returns integer language sql stable security definer set search_path = '' as $$
  select r.points from public.sales_motivation_rules r where r.code = p_code and r.active
$$;
revoke all on function private.sm_rule_points(text) from public, anon, authenticated;

create or replace function private.sm_rule_threshold(p_code text)
returns integer language sql stable security definer set search_path = '' as $$
  select r.threshold from public.sales_motivation_rules r where r.code = p_code and r.active
$$;
revoke all on function private.sm_rule_threshold(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Telecaller: call milestones, the daily target, calls beyond it
-- ---------------------------------------------------------------------------
create or replace function private.sm_telecaller_calls(p uuid, p_at timestamptz default now())
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_day date := private.sm_day(p_at);
  v_calls integer;
  t integer;
  v_aw uuid;
  v_pts integer;
  v_thr integer;
  v_blocks integer;
  v_new integer := 0;
  i integer;
begin
  if private.sm_role_of(p) is distinct from 'TELECALLER' or not (select s.enabled from private.sm_settings() s) then return; end if;
  select c.outgoing into v_calls from private.sm_calls(p, v_day) c;
  t := (private.tc_target_for(p, v_day)).daily_calls;
  -- no call target (or no call yet): no progress notice, never a made-up number
  if t is null or coalesce(v_calls, 0) = 0 then return; end if;

  if v_calls >= t then
    v_aw := private.sm_award(p, 'DAILY_CALL_TARGET', v_day, 'calls', v_day::text, 'DCT:' || p || ':' || v_day, 'Daily call target completed');
    v_pts := case when v_aw is not null then coalesce(private.sm_rule_points('DAILY_CALL_TARGET'), 0) else 0 end;
    perform private.sm_emit(p, 'CALL_TARGET_DONE', 'ACHIEVEMENT', 'CALLS', v_day, 'CTD:' || p || ':' || v_day,
      'Daily call target completed',
      'Excellent work! You completed your daily call target of ' || t || ' calls. Keep this momentum going!'
        || case when v_pts > 0 then ' You have earned ' || v_pts || ' motivation points by completing your calling target!' else '' end,
      v_pts, null, p_at);
    -- each block of extra calls beyond the target (5 by default) earns the extra-calls points, once per block
    v_thr := private.sm_rule_threshold('EXTRA_CALLS_5');
    if coalesce(v_thr, 0) > 0 and v_calls >= t + v_thr then
      v_blocks := least((v_calls - t) / v_thr, 100);
      for i in 1..v_blocks loop
        if private.sm_award(p, 'EXTRA_CALLS_5', v_day, 'calls', i::text, 'XC:' || p || ':' || v_day || ':' || i, 'Extra calls beyond the target') is not null then
          v_new := v_new + 1;
        end if;
      end loop;
      if v_new > 0 then
        perform private.sm_emit(p, 'EXTRA_CALLS', 'ACHIEVEMENT', 'CALLS', v_day, 'XCN:' || p || ':' || v_day || ':' || v_blocks,
          'Beyond your target',
          'You are ' || (v_calls - t) || ' calls past your daily target. You have earned ' || (v_new * coalesce(private.sm_rule_points('EXTRA_CALLS_5'), 0)) || ' more motivation points!',
          v_new * coalesce(private.sm_rule_points('EXTRA_CALLS_5'), 0), null, p_at);
      end if;
    end if;
  elsif v_calls * 100 >= 80 * t then
    perform private.sm_emit(p, 'CALL_PCT80', 'TARGET', 'CALLS', v_day, 'CP80:' || p || ':' || v_day, 'Almost there',
      'You are just ' || (t - v_calls) || ' calls away from your daily target. Keep going!', 0, null, p_at);
  elsif v_calls * 100 >= 50 * t then
    perform private.sm_emit(p, 'CALL_PCT50', 'TARGET', 'CALLS', v_day, 'CP50:' || p || ':' || v_day, 'Great start',
      'Great start! You have completed ' || v_calls || ' calls today. Make ' || (t - v_calls) || ' more calls to achieve your daily target!', 0, null, p_at);
  end if;
end $$;
revoke all on function private.sm_telecaller_calls(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Follow-ups: "all of the day's follow-ups are done" (Telecaller from Crocodial; Business Associate and Sales Executive from the lead pitch entries)
-- ---------------------------------------------------------------------------
create or replace function private.sm_follow_ups_check(p uuid, p_at timestamptz default now())
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  f record;
  v_aw uuid;
  v_pts integer;
begin
  if v_role is null or not (select s.enabled from private.sm_settings() s) then return; end if;
  if v_role = 'TELECALLER' then
    select * into f from private.sm_croc_follow_ups(p, v_day);
  elsif v_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    select * into f from private.sm_pitch_follow_ups(p, v_day);
  else
    return;
  end if;
  if coalesce(f.planned, 0) = 0 or f.done < f.planned then return; end if;
  v_aw := private.sm_award(p, 'ALL_FOLLOW_UPS', v_day, 'follow_ups', v_day::text, 'AFU:' || p || ':' || v_day, 'All follow-ups of the day completed');
  v_pts := case when v_aw is not null then coalesce(private.sm_rule_points('ALL_FOLLOW_UPS'), 0) else 0 end;
  perform private.sm_emit(p, 'FOLLOW_UPS_DONE', 'ACHIEVEMENT', 'FOLLOW_UPS', v_day, 'FUD:' || p || ':' || v_day, 'All follow-ups completed',
    'Well done! You completed all ' || f.planned || ' follow-ups planned for today.'
      || case when v_pts > 0 then ' You have earned ' || v_pts || ' motivation points!' else '' end, v_pts, null, p_at);
end $$;
revoke all on function private.sm_follow_ups_check(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Monthly revenue milestones (any eligible role that has a REVENUE target)
-- ---------------------------------------------------------------------------
create or replace function private.sm_revenue_check(p uuid, p_at timestamptz default now())
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at))::date;
  v_target numeric;
  v_sum numeric;
  v_pct integer;
  v_key text := to_char(v_from, 'YYYYMM');
begin
  if v_role is null or not (select s.enabled from private.sm_settings() s) then return; end if;
  select t.monthly_value into v_target from public.sales_motivation_targets t
   where t.sales_role = v_role and t.metric = 'REVENUE' and t.effective_from <= v_day and (t.effective_to is null or t.effective_to >= v_day)
   order by t.effective_from desc limit 1;
  if v_target is null then return; end if;
  select coalesce(sum(c.deal_amount), 0) into v_sum from public.customers c
   where c.owner_id = p and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
     and c.stage_changed_at >= (v_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((v_from + interval '1 month')::timestamp at time zone 'Asia/Kolkata');
  v_pct := floor(v_sum * 100 / v_target)::integer;
  if v_pct >= 100 then
    perform private.sm_emit(p, 'MONTH_REVENUE_DONE', 'ACHIEVEMENT', 'REVENUE', v_day, 'RV100:' || p || ':' || v_key, 'Monthly sales target achieved',
      'Congratulations! You achieved your monthly sales target.', 0, null, p_at);
  elsif v_pct >= 80 then
    perform private.sm_emit(p, 'MONTH_REVENUE_80', 'TARGET', 'REVENUE', v_day, 'RV80:' || p || ':' || v_key, 'Close to your monthly target',
      'You have reached ' || v_pct || '% of your monthly sales target. Keep pushing!', 0, null, p_at);
  elsif v_pct >= 50 then
    perform private.sm_emit(p, 'MONTH_REVENUE_50', 'TARGET', 'REVENUE', v_day, 'RV50:' || p || ':' || v_key, 'Halfway to your monthly target',
      'You have reached ' || v_pct || '% of your monthly sales target. Keep going!', 0, null, p_at);
  end if;
end $$;
revoke all on function private.sm_revenue_check(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Real-time triggers (never block the action they follow)
-- ---------------------------------------------------------------------------
-- demos: points per valid demo, the "demos in a day" bonus, and the reversal when a demo stops being valid
create or replace function private.tg_sm_ba_demos()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_valid boolean := new.status = 'COMPLETED' and new.authorised_person_attended and new.no_show is null;
  v_was boolean := tg_op = 'UPDATE' and old.status = 'COMPLETED' and old.authorised_person_attended and old.no_show is null;
  v_day date := private.sm_day(new.starts_at);
  v_n integer;
  v_thr integer;
  v_pts integer;
  v_pts5 integer;
  v_aw uuid;
  v_aw5 uuid;
begin
  if v_valid = v_was then return new; end if;
  begin
    v_thr := private.sm_rule_threshold('DEMOS_5_IN_DAY');
    v_n := private.sm_demos(new.assigned_to, v_day);
    if v_valid then
      v_aw := private.sm_award(new.assigned_to, 'DEMO_COMPLETED', v_day, 'ba_demo', new.id::text, 'DEMO:' || new.id, 'Demo completed');
      if v_aw is null then return new; end if;     -- not eligible, rule off, system off, or already awarded
      v_pts := coalesce(private.sm_rule_points('DEMO_COMPLETED'), 0);
      if coalesce(v_thr, 0) > 0 and v_n >= v_thr then
        v_aw5 := private.sm_award(new.assigned_to, 'DEMOS_5_IN_DAY', v_day, 'ba_demo_day', v_day::text, 'DEMOS5:' || new.assigned_to || ':' || v_day, 'Demos in a day goal');
      end if;
      if v_aw5 is not null then
        v_pts5 := coalesce(private.sm_rule_points('DEMOS_5_IN_DAY'), 0);
        perform private.sm_emit(new.assigned_to, 'DEMOS_GOAL', 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day, 'DG:' || new.assigned_to || ':' || v_day,
          'Demo goal achieved', 'Great job! You successfully completed ' || v_n || ' demos today. You earned ' || (v_pts + v_pts5) || ' motivation points!',
          v_pts + v_pts5, null, now());
      else
        perform private.sm_emit(new.assigned_to, 'DEMO_DONE', 'ACHIEVEMENT', 'DEMOS_COMPLETED', v_day, 'DD:' || new.id, 'Demo completed',
          case when coalesce(v_thr, 0) > v_n and private.sm_rule_points('DEMOS_5_IN_DAY') is not null
               then 'You have completed ' || v_n || ' demo' || case when v_n = 1 then '' else 's' end || ' today. Complete ' || (v_thr - v_n) || ' more demos to earn '
                    || private.sm_rule_points('DEMOS_5_IN_DAY') || ' additional points!'
               else 'Demo completed. Keep pushing!' end
            || case when v_pts > 0 then ' (+' || v_pts || ' points)' else '' end,
          v_pts, null, now());
      end if;
    else
      perform private.sm_reverse('DEMO:' || new.id, 'The demo is no longer a valid completed demo');
      if coalesce(v_thr, 0) > 0 and v_n < v_thr then
        perform private.sm_reverse('DEMOS5:' || new.assigned_to || ':' || v_day, 'Fewer valid demos than the goal');
      end if;
    end if;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'ba_demo', new.id, jsonb_build_object('error', left(sqlerrm, 300)));
  end;
  return new;
end $$;
revoke all on function private.tg_sm_ba_demos() from public, anon, authenticated;
drop trigger if exists sm_ba_demos on public.ba_demos;
create trigger sm_ba_demos after insert or update of status, authorised_person_attended, no_show on public.ba_demos
  for each row execute function private.tg_sm_ba_demos();

-- a Telecaller's lead handed over to a Business Associate = a qualified lead
create or replace function private.tg_sm_ba_contacts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_aw uuid;
  v_pts integer;
begin
  if new.telecaller_id is null then return new; end if;
  begin
    v_aw := private.sm_award(new.telecaller_id, 'QUALIFIED_LEAD', private.sm_day(new.created_at), 'ba_contact', new.id::text, 'QL:' || new.id, 'Qualified lead');
    if v_aw is not null then
      v_pts := coalesce(private.sm_rule_points('QUALIFIED_LEAD'), 0);
      perform private.sm_emit(new.telecaller_id, 'QUALIFIED_LEAD', 'ACHIEVEMENT', 'LEADS_GENERATED', private.sm_day(new.created_at), 'QLN:' || new.id,
        'Qualified lead', 'Great work! A lead you generated was handed over to a Business Associate.'
          || case when v_pts > 0 then ' You earned ' || v_pts || ' motivation points!' else '' end, v_pts, null, now());
    end if;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'ba_contact', new.id, jsonb_build_object('error', left(sqlerrm, 300)));
  end;
  return new;
end $$;
revoke all on function private.tg_sm_ba_contacts() from public, anon, authenticated;
drop trigger if exists sm_ba_contacts on public.ba_contacts;
create trigger sm_ba_contacts after insert on public.ba_contacts
  for each row execute function private.tg_sm_ba_contacts();

-- a lead Sales acquired becomes onboarding or a customer = a conversion (credited to the owner and to the Telecaller the lead came from)
create or replace function private.tg_sm_customers_conversion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_aw uuid;
  v_pts integer;
  v_tele uuid;
begin
  if not (old.lifecycle_stage in ('LEAD', 'POTENTIAL') and new.lifecycle_stage in ('ONBOARDING', 'CUSTOMER'))
     or coalesce(new.acquisition_division, 'SALES') <> 'SALES' then
    return new;
  end if;
  begin
    select bc.telecaller_id into v_tele from public.ba_contacts bc where bc.lead_id = new.id;
    foreach v_person in array array[new.owner_id, v_tele] loop
      continue when v_person is null;
      v_aw := private.sm_award(v_person, 'CONVERSION', private.sm_day(now()), 'customer', new.id::text, 'CONV:' || new.id || ':' || v_person, 'Customer conversion');
      if v_aw is not null then
        v_pts := coalesce(private.sm_rule_points('CONVERSION'), 0);
        perform private.sm_emit(v_person, 'CONVERSION', 'ACHIEVEMENT', 'CONVERSIONS', private.sm_day(now()), 'CVN:' || new.id || ':' || v_person,
          'New customer', 'Congratulations! A lead you worked on has become a customer.'
            || case when v_pts > 0 then ' You earned ' || v_pts || ' motivation points!' else '' end, v_pts, null, now());
      end if;
      perform private.sm_revenue_check(v_person, now());
    end loop;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'customer', new.id, jsonb_build_object('error', left(sqlerrm, 300)));
  end;
  return new;
end $$;
revoke all on function private.tg_sm_customers_conversion() from public, anon, authenticated;
drop trigger if exists sm_customers_conversion on public.customers;
create trigger sm_customers_conversion after update of lifecycle_stage on public.customers
  for each row when (old.lifecycle_stage is distinct from new.lifecycle_stage)
  execute function private.tg_sm_customers_conversion();

-- ---------------------------------------------------------------------------
-- 6. The scheduled run (service_role only; called from the Worker's 5-minute run)
-- ---------------------------------------------------------------------------
--  * Telecallers whose calls were synchronised in the last 20 minutes: the call milestones (a run that is late or twice does no harm: dedupe keys)
--  * people who have follow-ups planned today: the "all follow-ups done" check
create or replace function public.sales_motivation_run(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_day date := private.sm_day(p_now);
  v_calls integer := 0;
  v_fups integer := 0;
  v_start timestamptz := clock_timestamp();
begin
  if not (select s.enabled from private.sm_settings() s) then
    return jsonb_build_object('telecallers', 0, 'followUps', 0, 'skipped', 'DISABLED');
  end if;
  for r in
    select distinct m.profile_id as id
      from public.crocodial_ext_calls c
      join public.crocodial_employee_mappings m on m.connection_id = c.connection_id and m.external_employee_id = c.called_by_ext and m.status = 'APPROVED'
     where c.first_seen_at >= p_now - interval '20 minutes' and c.call_at >= (v_day::timestamp at time zone 'Asia/Kolkata')
       and private.sm_role_of(m.profile_id) = 'TELECALLER'
     limit 500
  loop
    exit when clock_timestamp() - v_start > interval '20 seconds';
    perform private.sm_telecaller_calls(r.id, p_now);
    v_calls := v_calls + 1;
  end loop;
  for r in
    select distinct x.id from (
      select c.owner_id as id from public.lead_pitch_history h join public.customers c on c.id = h.customer_id
       where h.follow_up_at >= (v_day::timestamp at time zone 'Asia/Kolkata') and h.follow_up_at < ((v_day + 1)::timestamp at time zone 'Asia/Kolkata')
      union
      select m.profile_id from public.crocodial_ext_followups f join public.crocodial_employee_mappings m
        on m.connection_id = f.connection_id and m.external_employee_id = f.created_by_ext and m.status = 'APPROVED'
       where f.scheduled_at >= (v_day::timestamp at time zone 'Asia/Kolkata') and f.scheduled_at < ((v_day + 1)::timestamp at time zone 'Asia/Kolkata') and f.missing_since is null
    ) x where x.id is not null and private.sm_role_of(x.id) is not null
    limit 1000
  loop
    exit when clock_timestamp() - v_start > interval '40 seconds';
    perform private.sm_follow_ups_check(r.id, p_now);
    v_fups := v_fups + 1;
  end loop;
  return jsonb_build_object('telecallers', v_calls, 'followUps', v_fups);
end $$;
revoke all on function public.sales_motivation_run(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_motivation_run(timestamptz) to service_role;

notify pgrst, 'reload schema';
