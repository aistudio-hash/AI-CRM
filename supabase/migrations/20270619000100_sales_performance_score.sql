-- =============================================================================
-- Sales performance evaluation, stage 2: the calculation (docs/SALES_PERFORMANCE.md; plan: docs/SALES_PERFORMANCE_PLAN.md)
--
-- Needs 20270618000100_sales_performance_foundation.sql first. Safe to run twice. Read functions and indexes only: it stores nothing, changes no lead, payment,
-- invoice, incentive or motivation function, and nothing a user can see changes.
--
--   private.sp_figures    what each person did in a range of days, from the tables that own each fact
--   private.sp_targets    each person's target for a range of days (working days less approved leave)
--   private.sp_evaluate   the two together: the six categories, the score out of 100, how much of it applies, the rating
--   public.sales_performance_get    one person: their own report, or of somebody they may see
--   public.sales_performance_list   the people they may see, page by page, with totals that count a sale once
--
-- "set jit = off": the planner would compile these large statements to machine code, which took 5.6 of the 8 seconds for 100 people (and 0.3 of 1.2 for one).
-- =============================================================================

create index if not exists ba_contact_events_actor_idx on public.ba_contact_events (actor_id, created_at) where kind = 'CONTACT';
create index if not exists lead_conversations_author_idx on public.lead_conversations (created_by, created_at) where source = 'MANUAL';
create index if not exists lead_pitch_history_author_idx on public.lead_pitch_history (created_by, created_at);
create index if not exists ba_quotations_sent_idx on public.ba_quotations (sent_at) where sent_at is not null;
create index if not exists ba_quotations_outcome_idx on public.ba_quotations (outcome_at) where outcome_at is not null;
create index if not exists ba_quotations_author_idx on public.ba_quotations (created_by, created_at) where revision = 1;
create index if not exists lead_stage_history_lost_day_idx on public.lead_stage_history (changed_at) where to_stage = 'LOST';
create index if not exists payment_requests_author_idx on public.payment_requests (requested_by, requested_at);
create index if not exists sales_performance_credits_day_idx on public.sales_performance_credits (day);

-- ---------------------------------------------------------------------------
-- 1. Figures
-- ---------------------------------------------------------------------------
-- Every sale that began or ended with a payment in these days: +1 when the first payment that stands is verified, -1 when the last one that stood is reversed (for the
-- people who had the +1). A sale that is paid in parts is one conversion.
create or replace function private.sp_conversions(p_from date, p_to date)
returns table (customer_id uuid, step integer, day date, closer_id uuid, closer_role text, closer_department_id uuid, closer_team_id uuid,
               telecaller_id uuid, telecaller_department_id uuid, telecaller_team_id uuid)
language sql stable security definer set search_path = '' as $$
  with x as (
    select c.*, sum(case c.kind when 'VERIFIED' then 1 else -1 end) over (partition by c.customer_id order by c.occurred_at, c.id) as standing
      from public.sales_performance_credits c
     where c.division = 'SALES' and c.customer_id in (select y.customer_id from public.sales_performance_credits y where y.day between p_from and p_to)),
  s as (select x.*, x.kind = 'VERIFIED' and x.standing = 1 as won, x.kind = 'REVERSED' and x.standing = 0 as undone from x),
  g as (select s.*, count(*) filter (where s.won) over (partition by s.customer_id order by s.occurred_at, s.id) as nth from s)
  select g.customer_id, case when g.won then 1 else -1 end, g.day, w.closer_id, w.closer_role, w.closer_department_id, w.closer_team_id,
         w.telecaller_id, w.telecaller_department_id, w.telecaller_team_id
    from g join g w on w.customer_id = g.customer_id and w.nth = g.nth and w.won
   where (g.won or g.undone) and g.day between p_from and p_to
$$;
revoke all on function private.sp_conversions(date, date) from public, anon, authenticated;

-- One lead, whatever it was reached through: the last ten digits of its phone number, so a Crocodial lead and its CRM lead are one lead
create or replace function private.sp_figures(p_people uuid[], p_from date, p_to date)
returns table (profile_id uuid, figures jsonb)
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_talk integer := coalesce((select s.successful_call_seconds from private.sm_settings() s), 60);   -- a "successful conversation", as in the motivation system
begin
  return query
  with ppl as materialized (
    select u.id, private.sm_role_of(u.id) as role, coalesce((select st.o_available and st.o_enabled from private.croc_person_state(u.id) st), false) as croc
      from (select distinct x as id from unnest(p_people) x) u),

  -- ---- calls ----
  calls as materialized (
    select p.id as pid, c.connection_id, c.lead_ext, c.phone_number, c.call_type, c.connected, coalesce(c.duration_seconds, 0) as secs
      from ppl p cross join lateral private.croc_person_calls(p.id, v_start, v_end) c),
  f_calls as (
    select c.pid, count(*) filter (where c.call_type = 'outgoing') as made, count(*) filter (where c.call_type = 'outgoing' and c.connected) as connected,
           coalesce(sum(c.secs) filter (where c.call_type = 'outgoing' and c.connected), 0) as talk
      from calls c group by c.pid),

  -- ---- leads reached: a connected call to a lead, a contact, conversation or pitch written down, a visit or a demo that took place. The day is the day it was recorded:
  -- a date the person types in could move work into another period ----
  touch as materialized (
    select c.pid, l.customer_id, private.croc_number_key(c.phone_number) as phone, c.connection_id::text || ':' || c.lead_ext::text as other, c.secs >= v_talk as talked
      from calls c left join public.crocodial_crm_lead_links l on l.connection_id = c.connection_id and l.external_lead_id = c.lead_ext and l.status = 'LINKED'
     where c.call_type = 'outgoing' and c.connected and c.lead_ext is not null
    union all
    select p.id, b.lead_id, null, null, false from ppl p join public.ba_contact_events e on e.actor_id = p.id and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end
      join public.ba_contacts b on b.id = e.contact_id
    union all
    select p.id, n.customer_id, null, null, true from ppl p join public.lead_conversations n on n.created_by = p.id and n.source = 'MANUAL' and n.created_at >= v_start and n.created_at < v_end
    union all
    select p.id, h.customer_id, null, null, h.customer_response is not null
      from ppl p join public.lead_pitch_history h on h.created_by = p.id and h.created_at >= v_start and h.created_at < v_end
    union all
    select p.id, v.lead_id, null, null, true from ppl p join public.lead_visits v on v.employee_id = p.id and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED')
       and v.completed_at >= v_start and v.completed_at < v_end
    union all
    select p.id, b.lead_id, null, null, true
      from ppl p join public.ba_demos d on d.assigned_to = p.id and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null and d.starts_at >= v_start and d.starts_at < v_end
      join public.ba_contacts b on b.id = d.contact_id),
  reached as materialized (
    select t.pid, coalesce(private.croc_number_key(c.phone), t.phone, t.customer_id::text, t.other) as key, (array_agg(c.id) filter (where c.id is not null))[1] as customer_id,
           bool_or(t.talked) as talked,
           bool_or(c.lifecycle_stage = 'LOST' or c.call_status = 'NOT_INTERESTED') as refused,
           bool_or(c.lead_status in ('INTERESTED', 'READY_TO_BUY') or c.call_status = 'INTERESTED' or c.lifecycle_stage in ('POTENTIAL', 'ONBOARDING', 'CUSTOMER')) as keen
      from touch t left join public.customers c on c.id = t.customer_id
     group by 1, 2),
  f_reached as (
    select r.pid, count(*) as leads, count(*) filter (where r.talked) as talked, count(*) filter (where r.refused) as refused,
           count(*) filter (where r.keen and r.refused is not true) as keen
      from reached r group by r.pid),

  -- ---- leads given to the person ----
  given as materialized (
    select distinct z.pid, private.croc_number_key(c.phone) as phone, z.customer_id from (
      select p.id as pid, h.customer_id from ppl p join public.lead_owner_history h on h.owner_id = p.id and h.assigned_at >= v_start and h.assigned_at < v_end
      union
      select p.id, b.lead_id from ppl p join public.ba_contacts b on b.assigned_to = p.id and b.assigned_at >= v_start and b.assigned_at < v_end) z
      join public.customers c on c.id = z.customer_id),
  f_given as (
    select g.pid, count(*) as leads,
           count(*) filter (where not exists (select 1 from reached r where r.pid = g.pid and r.key = coalesce(g.phone, g.customer_id::text))) as waiting
      from given g group by g.pid),

  -- ---- follow-ups due in these days: planned in Crocodial, or on a pitch ----
  due_croc as (
    select p.id as pid, f.scheduled_at as due_at, coalesce(f.done, false) as done, coalesce(f.completed_at, f.external_updated_at) as done_at
      from ppl p
      join public.crocodial_employee_mappings m on m.profile_id = p.id and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
      join public.crocodial_ext_followups f on f.connection_id = m.connection_id and f.created_by_ext = m.external_employee_id and f.missing_since is null
       and f.scheduled_at >= v_start and f.scheduled_at < v_end and f.scheduled_at >= m.effective_from and f.scheduled_at < coalesce(m.ended_at, 'infinity'::timestamptz)),
  planned as materialized (
    select h.id, h.customer_id, h.created_by as author, h.created_at, h.follow_up_at as due_at, c.owner_id, b.assigned_to, b.assigned_at,
           ((private.sm_day(h.follow_up_at) + 1)::timestamp at time zone 'Asia/Kolkata') as due_end
      from public.lead_pitch_history h join public.customers c on c.id = h.customer_id left join public.ba_contacts b on b.lead_id = h.customer_id
     where h.follow_up_at >= v_start and h.follow_up_at < v_end
       and (h.created_by = any (p_people) or c.owner_id = any (p_people) or b.assigned_to = any (p_people)          -- (nobody else can come out of due_pitch)
         or exists (select 1 from public.lead_owner_history o where o.customer_id = h.customer_id and o.owner_id = any (p_people)))
       and (c.lifecycle_stage in ('LEAD', 'POTENTIAL') or c.stage_changed_at >= h.follow_up_at)),       -- a lead won or lost before that day needs no follow-up
  author as materialized (select a.id, private.sm_role_of(a.id) as role from (select distinct q.author as id from planned q) a),
  due_pitch as (
    -- whoever planned it, unless the lead was given to somebody else before that day; planned by a manager: the person who has the lead
    select coalesce(
             (select n.owner_id from public.lead_owner_history n where n.customer_id = q.customer_id and n.assigned_at > q.created_at and n.assigned_at < q.due_end
                 and exists (select 1 from public.lead_owner_history o where o.customer_id = q.customer_id and o.previous_owner_id = q.author and o.assigned_at > q.created_at and o.assigned_at < q.due_end)
               order by n.assigned_at desc, n.id desc limit 1),
             case when q.assigned_to <> q.author and q.owner_id <> q.author and q.assigned_at > q.created_at and q.assigned_at < q.due_end then q.assigned_to end,
             case when a.role is not null then q.author end, q.assigned_to, q.owner_id) as pid,
           q.due_at,
           (select min(n.created_at) from public.lead_pitch_history n
             where n.customer_id = q.customer_id and n.created_at > q.created_at and length(btrim(coalesce(n.customer_response, ''))) >= 10) as done_at
      from planned q left join author a on a.id = q.author),
  due as (
    select d.pid, d.due_at, d.done, d.done_at from due_croc d
    union all select d.pid, d.due_at, d.done_at is not null, d.done_at from due_pitch d),
  f_due as (
    select d.pid, count(*) as due, count(*) filter (where d.done) as done,
           count(*) filter (where d.done and private.sm_day(d.done_at) <= private.sm_day(d.due_at)) as on_time,
           count(*) filter (where not d.done and d.due_at < now()) as overdue
      from due d group by d.pid),

  -- ---- demos: of the person who gives them; for a Telecaller, of the leads they handed over ----
  demos as materialized (
    select p.id as pid, d.id, d.contact_id, d.status, d.no_show, d.ends_at, d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null as valid
      from ppl p join public.ba_demos d on d.assigned_to = p.id and d.starts_at >= v_start and d.starts_at < v_end
     where p.role is distinct from 'TELECALLER'
    union all
    select p.id, d.id, d.contact_id, d.status, d.no_show, d.ends_at, d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
      from ppl p join public.ba_contacts b on b.telecaller_id = p.id join public.ba_demos d on d.contact_id = b.id and d.starts_at >= v_start and d.starts_at < v_end
     where p.role = 'TELECALLER'),
  f_demos as (
    select d.pid, count(*) filter (where d.status <> 'CANCELLED') as scheduled, count(*) filter (where d.valid) as completed, count(*) filter (where d.status = 'CANCELLED') as cancelled,
           count(*) filter (where d.status <> 'CANCELLED' and (d.no_show is not null or (d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at < now()))) as missed,
           count(distinct d.contact_id) filter (where d.valid) as leads,
           count(distinct d.contact_id) filter (where d.valid and (
             select sum(case x.kind when 'VERIFIED' then 1 else -1 end) from public.sales_performance_credits x join public.ba_contacts b on b.lead_id = x.customer_id
              where b.id = d.contact_id and x.division = 'SALES' and x.day <= p_to) > 0) as won
      from demos d group by d.pid),

  -- ---- pitches and quotations. A revision is the same quotation; it counts on the day it was first sent, for whoever sent it ----
  f_pitch as (
    select p.id as pid, count(distinct h.customer_id) as leads, count(distinct (h.customer_id, h.service_code)) filter (where h.service_code is not null) as products,
           count(distinct (h.customer_id, h.package_name)) filter (where h.package_name is not null) as packages
      from ppl p join public.lead_pitch_history h on h.created_by = p.id and h.created_at >= v_start and h.created_at < v_end group by p.id),
  f_drawn as (
    select p.id as pid, count(*) as n from ppl p join public.ba_quotations q on q.created_by = p.id and q.revision = 1 and q.created_at >= v_start and q.created_at < v_end group by p.id),
  quotes as materialized (
    select distinct on (q.quotation_no) q.quotation_no, q.sent_at as first_sent, coalesce(q.sent_by, q.owner_id, q.created_by) as pid,
           (select l.total from public.ba_quotations l where l.quotation_no = q.quotation_no and l.sent_at < v_end order by l.revision desc limit 1) as total,
           exists (select 1 from public.ba_quotations a where a.quotation_no = q.quotation_no and a.status = 'ACCEPTED' and a.outcome_at >= v_start and a.outcome_at < v_end) as accepted
      from public.ba_quotations q
     where q.sent_at is not null and q.quotation_no in (
       select y.quotation_no from public.ba_quotations y where y.sent_at >= v_start and y.sent_at < v_end
       union select y.quotation_no from public.ba_quotations y where y.outcome_at >= v_start and y.outcome_at < v_end)
     order by q.quotation_no, q.sent_at),
  f_quotes as (
    select q.pid, count(*) filter (where q.first_sent >= v_start and q.first_sent < v_end) as sent,
           coalesce(sum(q.total) filter (where q.first_sent >= v_start and q.first_sent < v_end), 0) as value, count(*) filter (where q.accepted) as accepted
      from quotes q group by q.pid),

  -- ---- sales and money: the closer and the Telecaller each in full ----
  steps as materialized (select s.*, coalesce(c.deal_amount, c.agreed_amount, 0) as worth from private.sp_conversions(p_from, p_to) s join public.customers c on c.id = s.customer_id),
  f_won as (
    select p.id as pid, sum(s.step) as net, count(*) filter (where s.step < 0) as undone, sum(s.step * s.worth) as value
      from ppl p join steps s on p.id in (s.closer_id, s.telecaller_id) group by p.id),
  f_money as (
    select p.id as pid, sum(x.amount) as net, coalesce(sum(x.amount) filter (where x.kind = 'VERIFIED'), 0) as collected, coalesce(-sum(x.amount) filter (where x.kind = 'REVERSED'), 0) as reversed
      from ppl p join public.sales_performance_credits x on x.division = 'SALES' and x.day between p_from and p_to and p.id in (x.closer_id, x.telecaller_id) group by p.id),
  sent as materialized (      -- sales sent to Accounts in these days (one per customer), and whether a verified payment stands now
    select distinct on (r.customer_id) r.customer_id, r.requested_by, b.telecaller_id, coalesce(c.deal_amount, c.agreed_amount, r.agreed_amount) as worth,
           coalesce((select sum(case x.kind when 'VERIFIED' then 1 else -1 end) from public.sales_performance_credits x where x.customer_id = r.customer_id), 0) > 0 as verified
      from public.payment_requests r join public.customers c on c.id = r.customer_id left join public.ba_contacts b on b.lead_id = r.customer_id
     where r.requested_at >= v_start and r.requested_at < v_end and r.status <> 'RETURNED' and coalesce(c.acquisition_division, 'SALES') = 'SALES'
     order by r.customer_id, r.requested_at),
  f_sent as (
    select p.id as pid, sum(s.worth) as value, count(*) filter (where not s.verified) as waiting from ppl p join sent s on p.id in (s.requested_by, s.telecaller_id) group by p.id),
  lost as materialized (
    select distinct h.customer_id,
           coalesce((select o.owner_id from public.lead_owner_history o where o.customer_id = h.customer_id and o.assigned_at <= h.changed_at order by o.assigned_at desc, o.id desc limit 1), c.owner_id) as owner_id,
           b.assigned_to
      from public.lead_stage_history h join public.customers c on c.id = h.customer_id left join public.ba_contacts b on b.lead_id = h.customer_id
     where h.to_stage = 'LOST' and h.changed_at >= v_start and h.changed_at < v_end),
  -- every lead the person had to do with in these days, once: given, reached or won. The conversion rate is a share of these, so it never passes 100%
  handled as (
    select z.pid, count(distinct z.key) as leads, count(distinct z.key) filter (where z.won) as won from (
      select g.pid, coalesce(g.phone, g.customer_id::text) as key, false as won from given g
      union all select r.pid, r.key, false from reached r
      union all select p.id, coalesce(private.croc_number_key(c.phone), c.id::text), true from ppl p join steps s on p.id in (s.closer_id, s.telecaller_id) join public.customers c on c.id = s.customer_id
                 group by p.id, c.id having sum(s.step) > 0) z group by z.pid),
  f_lost as (select p.id as pid, count(distinct l.customer_id) as n from ppl p join lost l on p.id in (l.owner_id, l.assigned_to) group by p.id)

  select p.id, jsonb_build_object(
    'leadsHandled', coalesce(a.leads, 0), 'leadsAssigned', coalesce(g.leads, 0), 'leadsContacted', coalesce(r.leads, 0), 'conversations', coalesce(r.talked, 0), 'leadsPendingContact', coalesce(g.waiting, 0),
    'leadsInterested', coalesce(r.keen, 0), 'leadsNotInterested', coalesce(r.refused, 0),
    'contactRate', case when g.leads > 0 then round((g.leads - g.waiting) * 100.0 / g.leads, 1) end,
    'callsMade', case when p.croc then coalesce(k.made, 0) end, 'callsConnected', case when p.croc then coalesce(k.connected, 0) end, 'talkSeconds', case when p.croc then coalesce(k.talk, 0) end,
    'followUpsDue', coalesce(f.due, 0), 'followUpsDone', coalesce(f.done, 0), 'followUpsOnTime', coalesce(f.on_time, 0), 'followUpsOverdue', coalesce(f.overdue, 0),
    'followUpRate', case when f.due > 0 then round(f.done * 100.0 / f.due, 1) end,
    'demosScheduled', coalesce(d.scheduled, 0), 'demosCompleted', coalesce(d.completed, 0), 'demosCancelled', coalesce(d.cancelled, 0), 'demosMissed', coalesce(d.missed, 0),
    'demoConversionRate', case when d.leads > 0 then round(d.won * 100.0 / d.leads, 1) end,
    'productsPitched', coalesce(h.products, 0), 'leadsPitched', coalesce(h.leads, 0), 'packagesProposed', coalesce(h.packages, 0),
    'quotationsCreated', coalesce(dr.n, 0), 'quotationsSent', coalesce(q.sent, 0), 'quotationsAccepted', coalesce(q.accepted, 0),
    'conversions', coalesce(w.net, 0), 'conversionsReversed', coalesce(w.undone, 0), 'awaitingVerification', coalesce(s.waiting, 0), 'leadsLost', coalesce(l.n, 0),
    'conversionRate', case when a.leads > 0 then round(a.won * 100.0 / a.leads, 1) end,
    'quotationValue', coalesce(q.value, 0), 'approvedSalesValue', coalesce(s.value, 0), 'verifiedSalesValue', coalesce(w.value, 0),
    'amountCollected', coalesce(m.collected, 0), 'amountReversed', coalesce(m.reversed, 0), 'verifiedRevenue', coalesce(m.net, 0))
    from ppl p left join f_calls k on k.pid = p.id left join f_reached r on r.pid = p.id left join f_given g on g.pid = p.id left join f_due f on f.pid = p.id
    left join f_demos d on d.pid = p.id left join f_pitch h on h.pid = p.id left join f_drawn dr on dr.pid = p.id left join f_quotes q on q.pid = p.id
    left join f_won w on w.pid = p.id left join f_money m on m.pid = p.id left join f_sent s on s.pid = p.id left join f_lost l on l.pid = p.id left join handled a on a.pid = p.id;
end $$;
revoke all on function private.sp_figures(uuid[], date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Targets
-- ---------------------------------------------------------------------------
-- What a person's target asks for in these days: day by day, on working days only, less approved leave (half a day: half) and not before they joined. A weekly number is
-- shared over the working days of its week and a monthly one over those of its month, so a full month without leave asks for exactly the monthly number.
--   target     up to p_cut (today, for a period that is not over)          full_target   the whole period
--   day_target the same as target, from daily numbers only (null: the person has none)
-- The order in which the three numbers are tried is given by p_prefer: a month's report asks for the monthly one first.
create or replace function private.sp_targets(p_people uuid[], p_from date, p_to date, p_cut date, p_prefer text)
returns table (profile_id uuid, metric text, target numeric, full_target numeric, day_target numeric)
language sql stable security definer set search_path = '' set jit = off as $$
  with ppl as materialized (
    select x.id, private.sm_role_of(x.id) as role, private.base_department(x.department_id) as dept, private.sm_day(coalesce(x.approved_at, x.created_at)) as joined
      from public.profiles x where x.id = any (p_people)),
  cal as materialized (       -- the working days of every month and week the range touches
    select d::date as day, private.office_working_day(d::date) as works, date_trunc('month', d)::date as mon, date_trunc('week', d)::date as wk
      from generate_series(least(date_trunc('month', p_from::timestamp), date_trunc('week', p_from::timestamp)),
                           greatest(date_trunc('month', p_to::timestamp) + interval '1 month' - interval '1 day', date_trunc('week', p_to::timestamp) + interval '6 days'), interval '1 day') d),
  days as materialized (
    select c.day, c.works, (select count(*) from cal m where m.mon = c.mon and m.works) as mdays, (select count(*) from cal w where w.wk = c.wk and w.works) as wdays
      from cal c where c.day between p_from and p_to),
  part as materialized (
    select p.id, p.role, p.dept, d.day, d.mdays, d.wdays,
           case when d.works then greatest(0, 1 - coalesce((select sum(case l.leave_type when 'FULL_DAY' then 1 else 0.5 end) from public.leave_requests l
                                      where l.employee_id = p.id and l.status = 'APPROVED' and d.day between l.start_date and l.end_date), 0)) else 0 end as share      -- a day off asks for zero, which is not the same as having no target
      from ppl p join days d on d.day >= p.joined where p.role is not null),
  rate as materialized (      -- private.sp_target for every department, role, metric and day at once
    select u.dept, u.role, t.metric, d.day,
           (array_agg(t.daily_value order by (t.department_id is not null) desc, t.effective_from desc) filter (where t.daily_value is not null))[1] as d,
           (array_agg(t.weekly_value order by (t.department_id is not null) desc, t.effective_from desc) filter (where t.weekly_value is not null))[1] as w,
           (array_agg(t.monthly_value order by (t.department_id is not null) desc, t.effective_from desc) filter (where t.monthly_value is not null))[1] as m
      from (select distinct p.dept, p.role from ppl p) u
      join public.sales_motivation_targets t on t.sales_role = u.role and (t.department_id is null or t.department_id = u.dept)
      join days d on d.day >= t.effective_from and (t.effective_to is null or d.day <= t.effective_to)
     group by 1, 2, 3, 4),
  want as (
    select x.id, r.metric, x.day, x.mdays, x.wdays, x.share, r.d, r.w, r.m
      from part x join rate r on r.dept is not distinct from x.dept and r.role = x.role and r.day = x.day
     where not (r.metric = 'CALLS' and x.role = 'TELECALLER')
       and not (r.metric = 'DEMOS_COMPLETED' and x.role = 'BUSINESS_ASSOCIATE' and (private.sm_demo_target_row(x.id, x.day)).id is not null)
    union all      -- a Business Associate's own, team's or department's demo target wins over the role's number, as in the motivation messages
    select x.id, 'DEMOS_COMPLETED', x.day, x.mdays, x.wdays, x.share, t.daily_demos, null, null
      from part x cross join lateral private.sm_demo_target_row(x.id, x.day) t where x.role = 'BUSINESS_ASSOCIATE' and t.id is not null
    union all      -- the Telecaller call target stays where it is set
    select x.id, 'CALLS', x.day, x.mdays, x.wdays, x.share, t.daily_calls, t.weekly_calls, null
      from part x cross join lateral private.tc_target_for(x.id, x.day) t where x.role = 'TELECALLER' and t.id is not null),
  asks as (
    select w.id, w.metric, w.day, w.d * w.share as own,
           w.share * case p_prefer when 'MONTH' then coalesce(w.m / nullif(w.mdays, 0), w.d, w.w / nullif(w.wdays, 0))
                                   when 'WEEK' then coalesce(w.w / nullif(w.wdays, 0), w.d, w.m / nullif(w.mdays, 0))
                                   else coalesce(w.d, w.w / nullif(w.wdays, 0), w.m / nullif(w.mdays, 0)) end as v
      from want w)
  select a.id, a.metric, round(coalesce(sum(a.v) filter (where a.day <= p_cut), 0), 2), round(sum(a.v), 2), round(sum(a.own) filter (where a.day <= p_cut), 2)
    from asks a group by a.id, a.metric
$$;
revoke all on function private.sp_targets(uuid[], date, date, date, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The score
-- ---------------------------------------------------------------------------
-- One measured number against its target. basis: PERIOD (the days of the report) or MONTH_TO_DATE (in a daily report, for what has no daily target)
create or replace function private.sp_item(p_metric text, p_actual numeric, p_target numeric, p_full numeric, p_basis text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('metric', p_metric, 'actual', p_actual, 'target', p_target, 'fullTarget', p_full, 'basis', p_basis,
    'percent', case when p_target > 0 and p_actual is not null then round(greatest(p_actual, 0) * 100 / p_target, 1) end)
$$;
revoke all on function private.sp_item(text, numeric, numeric, numeric, text) from public, anon, authenticated;

-- A category: its weight is shared equally by the items that have a target. No item with a target: it does not apply, which is neither full points nor zero.
create or replace function private.sp_category(p_key text, p_group text, p_weight numeric, p_items jsonb, p_reason text default null)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('key', p_key, 'group', p_group, 'weight', p_weight, 'items', p_items,
    'applicable', x.n > 0 and p_reason is null and p_weight > 0,
    'reason', case when p_weight <= 0 then 'NO_WEIGHT' else coalesce(p_reason, case when x.n = 0 then case when x.off then 'DAY_OFF' else 'NO_TARGET' end end) end,
    'points', case when x.n > 0 and p_reason is null and p_weight > 0 then p_weight * x.reached / x.n end)
    from (select count(*) filter (where (i ->> 'target')::numeric > 0) as n, coalesce(bool_or((i ->> 'target')::numeric = 0), false) as off,
                 -- (only items with a target: least() ignores a null, so one without would count as fully reached)
                 coalesce(sum(least(greatest((i ->> 'actual')::numeric, 0) / nullif((i ->> 'target')::numeric, 0), 1)) filter (where (i ->> 'target')::numeric > 0), 0) as reached
            from jsonb_array_elements(p_items) i) x
$$;
revoke all on function private.sp_category(text, text, numeric, jsonb, text) from public, anon, authenticated;

create or replace function private.sp_rating(p public.sales_performance_policies, p_score numeric, p_coverage numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p_score is null or p_coverage < p.min_coverage then 'NOT_ENOUGH_DATA' when p_score >= p.r_outstanding then 'OUTSTANDING' when p_score >= p.r_excellent then 'EXCELLENT'
              when p_score >= p.r_good then 'GOOD' when p_score >= p.r_needs_improvement then 'NEEDS_IMPROVEMENT' else 'REQUIRES_ATTENTION' end
$$;
revoke all on function private.sp_rating(public.sales_performance_policies, numeric, numeric) from public, anon, authenticated;

-- p_from to p_to: the whole period; what is not over is measured up to today, against the target up to today
create or replace function private.sp_evaluate(p_people uuid[], p_kind text, p_from date, p_to date)
returns table (profile_id uuid, sales_role text, figures jsonb, categories jsonb, activity_points numeric, activity_max numeric, result_points numeric, result_max numeric,
               coverage numeric, score numeric, rating text)
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_cut date := least(p_to, private.sm_day(now()));
  v_month date := date_trunc('month', p_to::timestamp)::date;
  v_daily boolean := p_kind = 'DAY';
  v_prefer text := case when p_kind in ('DAY', 'WEEK', 'MONTH') then p_kind when p_to - p_from >= 27 then 'MONTH' when p_to - p_from >= 6 then 'WEEK' else 'DAY' end;
  pol public.sales_performance_policies := private.sp_policy(least(p_to, private.sm_day(now())));
begin
  return query
  with fig as materialized (select f.* from private.sp_figures(p_people, p_from, v_cut) f),
  tgt as materialized (
    select t.profile_id as id, jsonb_object_agg(t.metric, jsonb_build_object('t', t.target, 'f', t.full_target, 'd', t.day_target)) as j
      from private.sp_targets(p_people, p_from, p_to, v_cut, v_prefer) t group by t.profile_id),
  -- a daily report: what has only a monthly target is measured from the 1st, or almost every day would score zero for sales
  mfig as materialized (select f.* from private.sp_figures(case when v_daily then p_people else '{}'::uuid[] end, v_month, v_cut) f),
  mtgt as materialized (
    select t.profile_id as id, jsonb_object_agg(t.metric, jsonb_build_object('t', t.target, 'f', t.full_target)) as j
      from private.sp_targets(case when v_daily then p_people else '{}'::uuid[] end, v_month, (v_month + interval '1 month' - interval '1 day')::date, v_cut, 'MONTH') t group by t.profile_id),
  one as (
    select f.profile_id as id, private.sm_role_of(f.profile_id) as role, f.figures as fg, coalesce(t.j, '{}'::jsonb) as tj, coalesce(m.figures, '{}'::jsonb) as mf, coalesce(mt.j, '{}'::jsonb) as mj
      from fig f left join tgt t on t.id = f.profile_id left join mfig m on m.profile_id = f.profile_id left join mtgt mt on mt.id = f.profile_id),
  items as (
    select o.*, i.key, i.it from one o cross join lateral (
      select z.key, case when v_daily and (o.tj -> z.metric ->> 'd') is null and (o.mj -> z.metric) is not null or v_daily and z.key in ('CONVERSIONS', 'REVENUE') and (o.mj -> z.metric) is not null
          then private.sp_item(z.metric, (o.mf ->> z.fig)::numeric, (o.mj -> z.metric ->> 't')::numeric, (o.mj -> z.metric ->> 'f')::numeric, 'MONTH_TO_DATE')
          else private.sp_item(z.metric, (o.fg ->> z.fig)::numeric, (o.tj -> z.metric ->> 't')::numeric, (o.tj -> z.metric ->> 'f')::numeric, 'PERIOD') end as it
        from (values ('DEMOS', 'DEMOS_COMPLETED', 'demosCompleted'), ('PITCHED', 'LEADS_PITCHED', 'leadsPitched'), ('QUOTED', 'QUOTATIONS', 'quotationsSent'),
                     ('CONVERSIONS', 'CONVERSIONS', 'conversions'), ('REVENUE', 'REVENUE', 'verifiedRevenue')) z(key, metric, fig)) i),
  sheet as (
    select o.id, o.role, o.fg,
      jsonb_build_array(
        -- leads reached; a Telecaller who has only a call target is measured by calls. Their calls cannot be read: not zero, but "does not apply"
        case when o.role = 'TELECALLER' and (o.fg ->> 'callsMade') is null
               then private.sp_category('LEAD_CONTACT', 'ACTIVITY', pol.w_lead_contact, jsonb_build_array(private.sp_item('LEADS_CONTACTED', null, (o.tj -> 'LEADS_CONTACTED' ->> 't')::numeric, (o.tj -> 'LEADS_CONTACTED' ->> 'f')::numeric, 'PERIOD')), 'SOURCE_UNAVAILABLE')
             when o.role = 'TELECALLER' and (o.tj -> 'LEADS_CONTACTED') is null
               then private.sp_category('LEAD_CONTACT', 'ACTIVITY', pol.w_lead_contact, jsonb_build_array(private.sp_item('CALLS', (o.fg ->> 'callsMade')::numeric, (o.tj -> 'CALLS' ->> 't')::numeric, (o.tj -> 'CALLS' ->> 'f')::numeric, 'PERIOD')))
             else private.sp_category('LEAD_CONTACT', 'ACTIVITY', pol.w_lead_contact, jsonb_build_array(private.sp_item('LEADS_CONTACTED', (o.fg ->> 'leadsContacted')::numeric, (o.tj -> 'LEADS_CONTACTED' ->> 't')::numeric, (o.tj -> 'LEADS_CONTACTED' ->> 'f')::numeric, 'PERIOD'))) end,
        -- follow-ups: never more is asked for than was due
        private.sp_category('FOLLOW_UPS', 'ACTIVITY', pol.w_follow_ups, jsonb_build_array(private.sp_item('FOLLOW_UPS', (o.fg ->> 'followUpsDone')::numeric,
            least(nullif((o.tj -> 'FOLLOW_UPS' ->> 't')::numeric, 0), (o.fg ->> 'followUpsDue')::numeric), (o.tj -> 'FOLLOW_UPS' ->> 'f')::numeric, 'PERIOD')),
          case when (o.fg ->> 'followUpsDue')::numeric = 0 then 'NOTHING_DUE' end),
        private.sp_category('DEMOS', 'ACTIVITY', pol.w_demos, jsonb_build_array(max(o.it::text) filter (where o.key = 'DEMOS')::jsonb)),
        private.sp_category('PITCHES', 'ACTIVITY', pol.w_pitches, jsonb_build_array(max(o.it::text) filter (where o.key = 'PITCHED')::jsonb, max(o.it::text) filter (where o.key = 'QUOTED')::jsonb)),
        private.sp_category('CONVERSIONS', 'RESULT', pol.w_conversions, jsonb_build_array(max(o.it::text) filter (where o.key = 'CONVERSIONS')::jsonb)),
        private.sp_category('REVENUE', 'RESULT', pol.w_revenue, jsonb_build_array(max(o.it::text) filter (where o.key = 'REVENUE')::jsonb))) as cats
      from items o group by o.id, o.role, o.fg, o.tj),
  added as (
    select s.*, a.* from sheet s cross join lateral (
      select coalesce(sum((c ->> 'points')::numeric) filter (where c ->> 'group' = 'ACTIVITY'), 0) as ap,
             coalesce(sum((c ->> 'weight')::numeric) filter (where c ->> 'group' = 'ACTIVITY' and (c ->> 'applicable')::boolean), 0) as am,
             coalesce(sum((c ->> 'points')::numeric) filter (where c ->> 'group' = 'RESULT'), 0) as rp,
             coalesce(sum((c ->> 'weight')::numeric) filter (where c ->> 'group' = 'RESULT' and (c ->> 'applicable')::boolean), 0) as rm
        from jsonb_array_elements(s.cats) c) a)
  select x.id, x.role, x.fg, x.cats, round(x.ap, 2), x.am, round(x.rp, 2), x.rm, x.am + x.rm,
         case when x.role is not null and x.am + x.rm > 0 then round((x.ap + x.rp) * 100 / (x.am + x.rm), 2) end,
         private.sp_rating(pol, case when x.role is not null and x.am + x.rm > 0 then (x.ap + x.rp) * 100 / (x.am + x.rm) end, x.am + x.rm)
    from added x;
end $$;
revoke all on function private.sp_evaluate(uuid[], text, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Periods and who may see whom
-- ---------------------------------------------------------------------------
-- (security definer only for the office calendar)
-- DAY, WEEK (Monday to Sunday) and MONTH of the day given (today when empty), or CUSTOM from-to; with the period before it for the comparison
create or replace function private.sp_period(p_kind text, p_day date, p_from date, p_to date, out o_kind text, out o_from date, out o_to date, out o_prev_from date, out o_prev_to date)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_day date := coalesce(p_day, private.sm_day(now()));
begin
  o_kind := upper(coalesce(p_kind, 'MONTH'));
  if o_kind = 'DAY' then
    o_from := v_day; o_to := v_day;
    -- compared with the working day before it, not with a Sunday
    select coalesce(max(d.day), v_day - 1) into o_prev_from from (select v_day - n as day from generate_series(1, 14) n) d where private.office_working_day(d.day);
    o_prev_to := o_prev_from;
  elsif o_kind = 'WEEK' then
    o_from := date_trunc('week', v_day::timestamp)::date; o_to := o_from + 6; o_prev_from := o_from - 7; o_prev_to := o_from - 1;
  elsif o_kind = 'MONTH' then
    o_from := date_trunc('month', v_day::timestamp)::date; o_to := (o_from + interval '1 month')::date - 1; o_prev_from := (o_from - interval '1 month')::date; o_prev_to := o_from - 1;
  elsif o_kind = 'CUSTOM' then
    if p_from is null or p_to is null then raise exception 'VALIDATION_ERROR: Choose a start and an end date.' using errcode = 'P0001'; end if;
    if p_from > p_to then raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = 'P0001'; end if;
    if p_to - p_from > 92 then raise exception 'VALIDATION_ERROR: Choose at most 93 days.' using errcode = 'P0001'; end if;
    o_from := p_from; o_to := p_to; o_prev_to := p_from - 1; o_prev_from := p_from - (p_to - p_from + 1);
  else
    raise exception 'VALIDATION_ERROR: Choose a day, a week, a month or a custom range.' using errcode = 'P0001';
  end if;
  if o_from > v_today then raise exception 'VALIDATION_ERROR: That period has not started yet.' using errcode = 'P0001'; end if;
  if o_from < date '2020-01-01' then raise exception 'VALIDATION_ERROR: Choose a date after 1 January 2020.' using errcode = 'P0001'; end if;
end $$;
revoke all on function private.sp_period(text, date, date, date) from public, anon, authenticated;

create or replace function private.sp_period_json(p_kind text, p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('kind', p_kind, 'from', p_from, 'to', p_to, 'until', least(p_to, private.sm_day(now())), 'complete', p_to < private.sm_day(now()), 'timezone', 'Asia/Kolkata')
$$;
revoke all on function private.sp_period_json(text, date, date) from public, anon, authenticated;

create or replace function private.sp_score_json(p_score numeric, p_rating text, p_coverage numeric, p_ap numeric, p_am numeric, p_rp numeric, p_rm numeric)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('score', p_score, 'rating', p_rating, 'coverage', p_coverage,
    'activity', jsonb_build_object('points', p_ap, 'of', p_am), 'result', jsonb_build_object('points', p_rp, 'of', p_rm))
$$;
revoke all on function private.sp_score_json(numeric, text, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;

-- One person: their own report (p_profile empty), or of somebody the caller may see (the rule of the Employee Performance report)
create or replace function public.sales_performance_get(p_profile uuid default null, p_kind text default 'MONTH', p_day date default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_id uuid := coalesce(p_profile, auth.uid());
  x public.profiles;
  w record;
  e record;
  b record;
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into x from public.profiles p where p.id = v_id;
  if x.id is null or not coalesce(x.id = auth.uid() or private.perf_visible(x.id, x.department_id), false) then     -- one answer for both: it does not tell who exists
    raise exception 'NOT_FOUND: You cannot see this person''s Sales performance.' using errcode = 'P0002';
  end if;
  select * into w from private.sp_period(p_kind, p_day, p_from, p_to);
  if private.sm_role_of(x.id) is null then
    return jsonb_build_object('evaluated', false, 'period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'employee', jsonb_build_object('id', x.id, 'name', x.full_name));
  end if;
  select * into e from private.sp_evaluate(array[x.id], w.o_kind, w.o_from, w.o_to);
  select * into b from private.sp_evaluate(array[x.id], w.o_kind, w.o_prev_from, w.o_prev_to);
  return jsonb_build_object('evaluated', true, 'period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'generatedAt', now(),
      'employee', jsonb_build_object('id', x.id, 'name', x.full_name, 'salesRole', e.sales_role, 'departmentId', x.department_id,
        'departmentName', (select d.name from public.departments d where d.id = x.department_id), 'teamId', x.team_id, 'teamName', (select t.name from public.teams t where t.id = x.team_id)),
      'categories', e.categories, 'figures', e.figures, 'policy', private.sp_policy_json(private.sp_policy(least(w.o_to, private.sm_day(now())))) - 'setBy',
      'previous', jsonb_build_object('from', w.o_prev_from, 'to', w.o_prev_to, 'figures', b.figures)
                  || private.sp_score_json(b.score, b.rating, b.coverage, b.activity_points, b.activity_max, b.result_points, b.result_max),
      'change', case when e.score is not null and b.score is not null then jsonb_build_object('points', e.score - b.score, 'percent', case when b.score > 0 then round((e.score - b.score) * 100 / b.score, 1) end) end)
    || private.sp_score_json(e.score, e.rating, e.coverage, e.activity_points, e.activity_max, e.result_points, e.result_max);
end $$;
revoke all on function public.sales_performance_get(uuid, text, date, date, date) from public, anon;
grant execute on function public.sales_performance_get(uuid, text, date, date, date) to authenticated;

-- Every sale and every payment of these days, once, with the two people, teams and departments it is credited to. A total over a group counts a line when the group is
-- on either side, so it never counts it twice. By team or department: the ones the two were in when the payment was verified, or somebody who moves would bring their
-- earlier sales along.
create or replace function private.sp_sales(p_from date, p_to date)
returns table (step integer, amount numeric, people uuid[], teams uuid[], departments uuid[])
language sql stable security definer set search_path = '' as $$
  with dep as materialized (select d.id, coalesce(d.facet_of, d.id) as base from public.departments d),
  x as (
    select s.step, null::numeric as amount, s.closer_id, s.telecaller_id, s.closer_team_id, s.telecaller_team_id, s.closer_department_id, s.telecaller_department_id
      from private.sp_conversions(p_from, p_to) s
    union all
    select null, c.amount, c.closer_id, c.telecaller_id, c.closer_team_id, c.telecaller_team_id, c.closer_department_id, c.telecaller_department_id
      from public.sales_performance_credits c where c.division = 'SALES' and c.day between p_from and p_to)
  select x.step, x.amount, array[x.closer_id, x.telecaller_id], array[x.closer_team_id, x.telecaller_team_id], array[a.base, b.base]
    from x left join dep a on a.id = x.closer_department_id left join dep b on b.id = x.telecaller_department_id
$$;
revoke all on function private.sp_sales(date, date) from public, anon, authenticated;

create or replace function private.sp_sales_json(p_steps bigint, p_collected numeric, p_reversed numeric)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('conversions', coalesce(p_steps, 0), 'verifiedRevenue', coalesce(p_collected, 0) + coalesce(p_reversed, 0),
    'amountCollected', coalesce(p_collected, 0), 'amountReversed', -coalesce(p_reversed, 0))
$$;
revoke all on function private.sp_sales_json(bigint, numeric, numeric) from public, anon, authenticated;

-- The people the caller may see, with their scores: a Team Lead their own people, a Department Head their department, a CEO the departments they manage, HR and the
-- Managing Director everybody. Anybody else sees themselves.
create or replace function public.sales_performance_list(p_kind text default 'MONTH', p_day date default null, p_from date default null, p_to date default null, p_department uuid default null,
  p_team uuid default null, p_role text default null, p_sort text default 'SCORE', p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  w record;
  v_sort text := upper(coalesce(p_sort, 'SCORE'));
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_ids uuid[];
  v_deps uuid[] := '{}';
  v_teams uuid[] := '{}';
  v_whose uuid[];
  v_cut date;
  v_places boolean := private.my_role() not in ('TEAM_HEAD', 'TEAM_MEMBER') and p_role is null;      -- totals by department or team, not by person
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if p_role is not null and p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose a Sales role from the list.' using errcode = 'P0001';
  end if;
  if v_sort not in ('SCORE', 'LOWEST', 'NAME', 'CONVERSIONS', 'REVENUE') then raise exception 'VALIDATION_ERROR: Choose how to sort the list.' using errcode = 'P0001'; end if;
  select * into w from private.sp_period(p_kind, p_day, p_from, p_to);
  v_cut := least(w.o_to, private.sm_day(now()));
  select coalesce(array_agg(p.id), '{}') into v_ids from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
   where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and (p_department is null or private.base_department(p.department_id) = private.base_department(p_department))
     and (p_team is null or p.team_id = p_team) and private.sm_role_of(p.id) is not null and (p_role is null or private.sm_role_of(p.id) = p_role)
     and private.perf_visible(p.id, p.department_id);
  -- whose sales the totals hold: everything the department (or team) sold in those days, also by people who have left it since. A Team Lead, and a list of one role: the
  -- people of the list only
  if v_places then
    if p_team is not null then
      select coalesce(array_agg(t.id), '{}') into v_teams from public.teams t where t.id = p_team and t.division = 'SALES' and private.perf_visible(null::uuid, t.department_id)
         and (p_department is null or private.base_department(t.department_id) = private.base_department(p_department));
    else
      select coalesce(array_agg(d.id), '{}') into v_deps from public.departments d where d.facet_of is null and (p_department is null or d.id = private.base_department(p_department))
         and private.perf_visible(null::uuid, d.id);
    end if;
  end if;

  v_whose := v_ids || case when private.my_role() = 'TEAM_HEAD' and p_team is null and p_role is null then array[auth.uid()] else '{}'::uuid[] end;     -- a Team Lead's own sales too

  return (
    with ev as materialized (
      select e.*, p.full_name, p.department_id, p.team_id, d.name as department_name, t.name as team_name
        from private.sp_evaluate(v_ids, w.o_kind, w.o_from, w.o_to) e join public.profiles p on p.id = e.profile_id
        left join public.departments d on d.id = p.department_id left join public.teams t on t.id = p.team_id),
    sales as materialized (select s.* from private.sp_sales(w.o_from, v_cut) s),
    ranked as (
      select e.*, row_number() over (order by
          case when v_sort = 'NAME' then lower(e.full_name) end, case when v_sort in ('SCORE', 'LOWEST') and e.rating = 'NOT_ENOUGH_DATA' then 1 else 0 end,
          case when v_sort = 'SCORE' then e.score end desc nulls last, case when v_sort = 'LOWEST' then e.score end nulls last,
          case when v_sort = 'CONVERSIONS' then (e.figures ->> 'conversions')::numeric when v_sort = 'REVENUE' then (e.figures ->> 'verifiedRevenue')::numeric end desc nulls last,
          lower(e.full_name), e.profile_id) as rn
        from ev e)
    select jsonb_build_object('period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'generatedAt', now(), 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from ev),
      'items', coalesce((select jsonb_agg(jsonb_build_object('employee', jsonb_build_object('id', r.profile_id, 'name', r.full_name, 'salesRole', r.sales_role, 'departmentId', r.department_id,
            'departmentName', r.department_name, 'teamId', r.team_id, 'teamName', r.team_name), 'categories', r.categories, 'figures', r.figures)
          || private.sp_score_json(r.score, r.rating, r.coverage, r.activity_points, r.activity_max, r.result_points, r.result_max) order by r.rn)
          from ranked r where r.rn > (v_page - 1) * v_size and r.rn <= v_page * v_size), '[]'::jsonb),
      'totals', (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
                  where case when v_places then s.teams && v_teams or s.departments && v_deps else s.people && v_whose end)
        || (select jsonb_build_object('people', count(*), 'rated', count(*) filter (where e.rating <> 'NOT_ENOUGH_DATA'),
                   'averageScore', round(avg(e.score) filter (where e.rating <> 'NOT_ENOUGH_DATA'), 1)) from ev e)
        || jsonb_build_object('ratings', coalesce((select jsonb_object_agg(q.rating, q.n) from (select e.rating, count(*) as n from ev e group by e.rating) q), '{}'::jsonb)),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('teamId', q.team_id, 'teamName', q.team_name, 'departmentId', q.department_id, 'departmentName', q.department_name, 'people', q.n,
            'averageScore', q.avg)
          || (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
               where case when v_places then q.team_id = any (s.teams) else s.people && q.ids end)
          order by q.department_name, q.team_name)
          from (select e.team_id, e.team_name, e.department_id, e.department_name, count(*) as n, round(avg(e.score) filter (where e.rating <> 'NOT_ENOUGH_DATA'), 1) as avg, array_agg(e.profile_id) as ids
                  from ev e group by 1, 2, 3, 4) q), '[]'::jsonb)));
end $$;
revoke all on function public.sales_performance_list(text, date, date, date, uuid, uuid, text, text, integer, integer) from public, anon;
grant execute on function public.sales_performance_list(text, date, date, date, uuid, uuid, text, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
