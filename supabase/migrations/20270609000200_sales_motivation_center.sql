-- =============================================================================
-- Sales Motivation, stage 3: the employee's Notification Center (docs/SALES_MOTIVATION.md)
--
--  What an eligible Telecaller, Business Associate or Sales Executive sees about themselves: their motivation notices (with the Achievements / Targets /
--  Reminders filters), their points (today, this week, this month, total, and the history with reversals) and their progress against today's and this
--  month's targets. Read only, except "mark as read" on the person's own motivation notices.
--
--  Every function works for the SIGNED-IN person only: none takes a profile id, so there is no way to ask for somebody else's points or notices. A person who is
--  not eligible (Support, Technical, Accounts, HR, Team Lead, Department Head...) gets "eligible: false" and nothing else. Nothing is written except the read
--  mark on the person's own notices. Needs stage 1 (20270608000100) and stage 2 (20270609000100). Safe to run twice. Nothing is deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Helpers (private)
-- ---------------------------------------------------------------------------
-- the target that applies to a role and metric on a day (null = none set: the screen then shows the number without a percentage)
create or replace function private.sm_target(p_role text, p_metric text, p_day date, p_monthly boolean)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when p_monthly then t.monthly_value else t.daily_value end
    from public.sales_motivation_targets t
   where t.sales_role = p_role and t.metric = p_metric and t.effective_from <= p_day and (t.effective_to is null or t.effective_to >= p_day)
   order by t.effective_from desc limit 1
$$;
revoke all on function private.sm_target(text, text, date, boolean) from public, anon, authenticated;

create or replace function private.sm_item(p_metric text, p_label text, p_period text, p_current numeric, p_target numeric)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('metric', p_metric, 'label', p_label, 'period', p_period, 'current', coalesce(p_current, 0), 'target', p_target,
                            'percent', case when p_target is not null and p_target > 0 then floor(coalesce(p_current, 0) * 100 / p_target)::integer end)
$$;
revoke all on function private.sm_item(text, text, text, numeric, numeric) from public, anon, authenticated;

-- customers a person won this month (the Won rule: a lead Sales acquired that became onboarding or a customer), as owner or as the Telecaller on the hand-over
create or replace function private.sm_month_wins(p uuid, p_from date)
returns table (wins integer, revenue numeric)
language sql stable security definer set search_path = '' as $$
  select count(*)::int, coalesce(sum(c.deal_amount), 0)
    from public.customers c
   where c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
     and c.stage_changed_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((p_from + interval '1 month')::timestamp at time zone 'Asia/Kolkata')
     and (c.owner_id = p or exists (select 1 from public.ba_contacts b where b.lead_id = c.id and b.telecaller_id = p))
$$;
revoke all on function private.sm_month_wins(uuid, date) from public, anon, authenticated;

-- the person's progress today and this month, by role. A metric with no target shows the number only.
create or replace function private.sm_progress(p uuid, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at))::date;
  v_out jsonb := '[]'::jsonb;
  c record;
  f record;
  w record;
  v_target numeric;
begin
  if v_role is null then return v_out; end if;
  select * into w from private.sm_month_wins(p, v_from);
  if v_role = 'TELECALLER' then
    select * into c from private.sm_calls(p, v_day);
    v_target := (private.tc_target_for(p, v_day)).daily_calls;
    v_out := v_out || private.sm_item('CALLS', 'Calls made', 'TODAY', c.outgoing, v_target);
    v_out := v_out || private.sm_item('CONNECTED_CALLS', 'Successful calls', 'TODAY', c.successful, private.sm_target(v_role, 'CONNECTED_CALLS', v_day, false));
    select * into f from private.sm_croc_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('LEADS_GENERATED', 'Qualified leads', 'TODAY',
      (select count(*) from public.ba_contacts b where b.telecaller_id = p and private.sm_day(b.created_at) = v_day), private.sm_target(v_role, 'LEADS_GENERATED', v_day, false));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sm_target(v_role, 'CONVERSIONS', v_day, true));
  elsif v_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    v_out := v_out || private.sm_item('DEMOS_COMPLETED', 'Demos completed', 'TODAY', private.sm_demos(p, v_day), private.sm_target(v_role, 'DEMOS_COMPLETED', v_day, false));
    select * into f from private.sm_pitch_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sm_target(v_role, 'CONVERSIONS', v_day, true));
    v_out := v_out || private.sm_item('REVENUE', 'Revenue won', 'MONTH', w.revenue, private.sm_target(v_role, 'REVENUE', v_day, true));
  end if;
  return v_out;
end $$;
revoke all on function private.sm_progress(uuid, timestamptz) from public, anon, authenticated;

-- the signed-in person, or "Sign in first"
create or replace function private.sm_me()
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in to see your motivation notifications.' using errcode = '42501'; end if;
  return auth.uid();
end $$;
revoke all on function private.sm_me() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The summary: eligibility, points, unread counts, progress
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.sm_me();
  s public.sales_motivation_settings := private.sm_settings();
  v_role text := private.sm_role_of(v_me);
  v_day date := private.sm_day(now());
  v_week date := date_trunc('week', private.sm_day(now())::timestamp)::date;      -- Monday
  v_month date := date_trunc('month', private.sm_day(now())::timestamp)::date;
begin
  -- not a Sales employee of the four roles (or the system is off): the screen shows nothing
  if v_role is null or not s.enabled then
    return jsonb_build_object('eligible', v_role is not null, 'enabled', s.enabled, 'role', v_role);
  end if;
  return jsonb_build_object(
    'eligible', true, 'enabled', true, 'role', v_role, 'day', v_day,
    'points', (select jsonb_build_object(
        'today', coalesce(sum(x.points) filter (where x.day = v_day), 0),
        'week', coalesce(sum(x.points) filter (where x.day >= v_week), 0),
        'month', coalesce(sum(x.points) filter (where x.day >= v_month), 0),
        'total', coalesce(sum(x.points), 0))
      from public.sales_motivation_points x where x.profile_id = v_me),
    'unread', (select jsonb_build_object(
        'all', count(*),
        'achievements', count(*) filter (where n.data->>'category' = 'ACHIEVEMENT'),
        'targets', count(*) filter (where n.data->>'category' = 'TARGET'),
        'reminders', count(*) filter (where n.data->>'category' = 'REMINDER'))
      from public.notifications n where n.recipient_id = v_me and n.type like 'SM\_%' and n.read_at is null),
    'progress', private.sm_progress(v_me, now()));
end $$;
revoke all on function public.sales_motivation_me() from public, anon;
grant execute on function public.sales_motivation_me() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The notices (own, newest first, filtered)
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_notices(p_filter text default 'ALL', p_page integer default 1, p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.sm_me();
  v_filter text := upper(coalesce(nullif(btrim(p_filter), ''), 'ALL'));
  v_total integer;
  v_items jsonb;
begin
  if v_filter not in ('ALL', 'UNREAD', 'ACHIEVEMENT', 'TARGET', 'REMINDER') then
    raise exception 'VALIDATION_ERROR: Choose All, Unread, Achievements, Targets or Reminders.' using errcode = 'P0001';
  end if;
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Show 1 to 50 notifications per page.' using errcode = 'P0001'; end if;

  select count(*) into v_total from public.notifications n
   where n.recipient_id = v_me and n.type like 'SM\_%'
     and (v_filter = 'ALL' or (v_filter = 'UNREAD' and n.read_at is null) or n.data->>'category' = v_filter);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'kind', substr(r.type, 4), 'category', r.data->>'category', 'metric', r.data->>'metric', 'title', r.title, 'body', r.body,
           'points', coalesce((r.data->>'points')::integer, 0), 'day', r.data->>'day', 'quiet', coalesce((r.data->>'quiet')::boolean, false),
           'readAt', r.read_at, 'createdAt', r.created_at) order by r.created_at desc, r.id), '[]'::jsonb)
    into v_items
    from (select n.* from public.notifications n
           where n.recipient_id = v_me and n.type like 'SM\_%'
             and (v_filter = 'ALL' or (v_filter = 'UNREAD' and n.read_at is null) or n.data->>'category' = v_filter)
           order by n.created_at desc, n.id
           limit p_page_size offset (p_page - 1) * p_page_size) r;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', p_page, 'pageSize', p_page_size);
end $$;
revoke all on function public.sales_motivation_notices(text, integer, integer) from public, anon;
grant execute on function public.sales_motivation_notices(text, integer, integer) to authenticated;

-- one notice, or every unread motivation notice, marked read; only the person's own, and never another kind of notification
create or replace function public.sales_motivation_mark_read(p_id uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.sm_me();
  v_n integer;
begin
  update public.notifications n set read_at = now()
   where n.recipient_id = v_me and n.type like 'SM\_%' and n.read_at is null and (p_id is null or n.id = p_id);
  get diagnostics v_n = row_count;
  if p_id is not null and v_n = 0 and not exists (select 1 from public.notifications n where n.id = p_id and n.recipient_id = v_me and n.type like 'SM\_%') then
    raise exception 'NOT_FOUND: Notification not found.' using errcode = 'P0001';
  end if;
  return v_n;
end $$;
revoke all on function public.sales_motivation_mark_read(uuid) from public, anon;
grant execute on function public.sales_motivation_mark_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The points history (own ledger, newest first, reversals shown as such)
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_points_history(p_page integer default 1, p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.sm_me();
  v_total integer;
  v_items jsonb;
begin
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Show 1 to 50 rows per page.' using errcode = 'P0001'; end if;
  select count(*) into v_total from public.sales_motivation_points x where x.profile_id = v_me;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'day', r.day, 'points', r.points, 'reason', r.reason, 'rule', r.rule_code, 'ruleName', r.rule_name,
           'reversal', r.reverses_id is not null, 'createdAt', r.created_at) order by r.created_at desc, r.id), '[]'::jsonb)
    into v_items
    from (select x.*, q.name as rule_name from public.sales_motivation_points x
            left join public.sales_motivation_rules q on q.code = x.rule_code
           where x.profile_id = v_me
           order by x.created_at desc, x.id
           limit p_page_size offset (p_page - 1) * p_page_size) r;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', p_page, 'pageSize', p_page_size);
end $$;
revoke all on function public.sales_motivation_points_history(integer, integer) from public, anon;
grant execute on function public.sales_motivation_points_history(integer, integer) to authenticated;

notify pgrst, 'reload schema';
