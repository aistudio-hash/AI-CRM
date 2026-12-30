-- =============================================================================
-- Sales performance: the contact history and the follow-ups list of a lead count in the score, from 1 January 2027 (docs/SALES_PERFORMANCE.md, "Contact history and follow-ups").
-- Owner's decision of 30 Dec 2026.
--
--   1. private.sp_records_from(): the first day it applies to. Contacts written and follow-ups due before it count as before, so December and older periods keep their figures.
--   2. private.sp_figures(): a lead reached in the contact history (Connected, Replied, Met) is a lead contacted, once per lead and phone number whatever else reached it.
--      The follow-ups are those of the lead's list instead of the dates on pitches (the list has them too): done with a result, not counted when cancelled, missed when the time
--      passed without a result. A follow-up that Crocodial copied to the lead stays one follow-up.
--   3. private.sales_activity_report(): does not add what the score counts now.
--
-- No weight, target, stored report or data changes; two indexes are added. Safe to run twice; no temporary tables. Run after 20270713000100. The CRM works the same before it is run.
-- =============================================================================

create or replace function private.sp_records_from()
returns date language sql immutable set search_path = '' as $$ select date '2027-01-01' $$;
revoke all on function private.sp_records_from() from public, anon, authenticated;

create index if not exists lead_interactions_author_idx on public.lead_interactions (created_by, occurred_at);
create index if not exists lead_follow_ups_all_due_idx on public.lead_follow_ups (due_at);

-- ---- as in 20270706000100, with the contact history and the follow-ups list ----
create or replace function private.sp_figures(p_people uuid[], p_from date, p_to date)
returns table (profile_id uuid, figures jsonb)
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_talk integer := coalesce((select s.successful_call_seconds from private.sm_settings() s), 60);   -- a "successful conversation", as in the motivation system
  v_records timestamptz := private.sp_records_from()::timestamp at time zone 'Asia/Kolkata';   -- from here the contact history and the follow-ups list count
begin
  return query
  with ppl as materialized (
    select u.id, private.sp_role_of(u.id) as role, coalesce((select st.o_available and st.o_enabled from private.croc_person_state(u.id) st), false) as croc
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
      join public.ba_contacts b on b.id = d.contact_id
    union all
    -- the contact history of a lead (20270707000100): the customer was reached. occurred_at is the moment it was written, nobody can type it
    select p.id, i.customer_id, null, null, true from ppl p join public.lead_interactions i on i.created_by = p.id and i.outcome in ('CONNECTED', 'REPLIED', 'MET')
       and i.occurred_at >= greatest(v_start, v_records) and i.occurred_at < v_end),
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

  -- ---- follow-ups due in these days: planned in Crocodial, or on a pitch; from v_records in the follow-ups list of the lead (20270711000100), which holds the dates of the pitches too.
  -- Crocodial's own follow-ups are copied to the lead and so into that list: such a pair is one follow-up, Crocodial's, and it is done when either of the two is ----
  pair as materialized (
    select x.connection_id, x.external_id, l.customer_id, x.missing_since is null and exists (
             select 1 from public.crocodial_employee_mappings m where m.connection_id = x.connection_id and m.external_employee_id = x.created_by_ext and m.status in ('APPROVED', 'REVOKED')
                and x.scheduled_at >= m.effective_from and x.scheduled_at < coalesce(m.ended_at, 'infinity'::timestamptz)) as counts,
           private.sm_day(x.scheduled_at) as day,
           (select min(n.closed_at) from public.lead_follow_ups n where n.customer_id = l.customer_id and n.status in ('DONE', 'NO_ANSWER') and private.sm_day(n.due_at) = private.sm_day(x.scheduled_at)) as closed_at
      from public.crocodial_ext_followups x
      join public.crocodial_crm_lead_links l on l.connection_id = x.connection_id and l.external_lead_id = x.lead_ext and l.status = 'LINKED' and l.customer_id is not null
     where x.scheduled_at >= greatest(v_start, v_records) and x.scheduled_at < v_end),
  due_croc as (
    select p.id as pid, f.scheduled_at as due_at, coalesce(f.done, false) or q.closed_at is not null as done,
           case when coalesce(f.done, false) then least(coalesce(f.completed_at, f.external_updated_at), q.closed_at) else q.closed_at end as done_at
      from ppl p
      join public.crocodial_employee_mappings m on m.profile_id = p.id and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
      join public.crocodial_ext_followups f on f.connection_id = m.connection_id and f.created_by_ext = m.external_employee_id and f.missing_since is null
       and f.scheduled_at >= v_start and f.scheduled_at < v_end and f.scheduled_at >= m.effective_from and f.scheduled_at < coalesce(m.ended_at, 'infinity'::timestamptz)
      left join pair q on q.connection_id = f.connection_id and q.external_id = f.external_id),
  planned as materialized (
    select h.id, h.customer_id, h.created_by as author, h.created_at, h.follow_up_at as due_at, c.owner_id, b.assigned_to, b.assigned_at,
           ((private.sm_day(h.follow_up_at) + 1)::timestamp at time zone 'Asia/Kolkata') as due_end, false as listed, null::timestamptz as closed_at
      from public.lead_pitch_history h join public.customers c on c.id = h.customer_id left join public.ba_contacts b on b.lead_id = h.customer_id
     where h.follow_up_at >= v_start and h.follow_up_at < least(v_end, v_records)
       and (h.created_by = any (p_people) or c.owner_id = any (p_people) or b.assigned_to = any (p_people)          -- (nobody else can come out of due_pitch)
         or exists (select 1 from public.lead_owner_history o where o.customer_id = h.customer_id and o.owner_id = any (p_people)))
       and (c.lifecycle_stage in ('LEAD', 'POTENTIAL') or c.stage_changed_at >= h.follow_up_at)       -- a lead won or lost before that day needs no follow-up
    union all
    -- the list: done when a result was written, reached or not. Not a cancelled one; without a result not when the lead was sent to Accounts, won or lost by the end of that day
    select n.id, n.customer_id, n.created_by, n.created_at, n.due_at, c.owner_id, b.assigned_to, b.assigned_at, ((private.sm_day(n.due_at) + 1)::timestamp at time zone 'Asia/Kolkata'), true, n.closed_at
      from public.lead_follow_ups n join public.customers c on c.id = n.customer_id left join public.ba_contacts b on b.lead_id = n.customer_id
     where n.due_at >= greatest(v_start, v_records) and n.due_at < v_end and n.status <> 'CANCELLED'
       and (n.created_by = any (p_people) or c.owner_id = any (p_people) or b.assigned_to = any (p_people)
         or exists (select 1 from public.lead_owner_history o where o.customer_id = n.customer_id and o.owner_id = any (p_people)))
       and (n.status <> 'PLANNED' or c.lifecycle_stage in ('LEAD', 'POTENTIAL') or c.stage_changed_at >= ((private.sm_day(n.due_at) + 1)::timestamp at time zone 'Asia/Kolkata'))
       and not (n.status = 'PLANNED' and exists (select 1 from public.payment_requests y where y.customer_id = n.customer_id and y.status <> 'RETURNED'
                                                    and y.requested_at < ((private.sm_day(n.due_at) + 1)::timestamp at time zone 'Asia/Kolkata')))
       and not exists (select 1 from pair q where q.customer_id = n.customer_id and q.day = private.sm_day(n.due_at) and (q.counts or n.status = 'PLANNED'))),
  -- (sm_role_of on purpose: what a Team Lead plans for a member's lead stays due for the member, whether the Team Lead is scored or not)
  author as materialized (select a.id, private.sm_role_of(a.id) as role from (select distinct q.author as id from planned q) a),
  due_pitch as (
    -- whoever planned it, unless the lead was given to somebody else before that day; planned by a manager: the person who has the lead
    select coalesce(
             (select n.owner_id from public.lead_owner_history n where n.customer_id = q.customer_id and n.assigned_at > q.created_at and n.assigned_at < q.due_end
                 and exists (select 1 from public.lead_owner_history o where o.customer_id = q.customer_id and o.previous_owner_id = q.author and o.assigned_at > q.created_at and o.assigned_at < q.due_end)
               order by n.assigned_at desc, n.id desc limit 1),
             case when q.assigned_to <> q.author and q.owner_id <> q.author and q.assigned_at > q.created_at and q.assigned_at < q.due_end then q.assigned_to end,
             case when a.role is not null then q.author end, q.assigned_to,
             case when q.listed then (select o.owner_id from public.lead_owner_history o where o.customer_id = q.customer_id and o.assigned_at < q.due_end order by o.assigned_at desc, o.id desc limit 1) end,
             q.owner_id) as pid,
           q.due_at,
           case when q.listed then q.closed_at else (select min(n.created_at) from public.lead_pitch_history n
             where n.customer_id = q.customer_id and n.created_at > q.created_at and length(btrim(coalesce(n.customer_response, ''))) >= 10) end as done_at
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

-- ---- as in 20270713000100, without counting the contact history a second time ----
create or replace function private.sales_activity_report(p_filters jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_today date := private.sm_day(now());
  v_to date := least(coalesce(nullif(p_filters ->> 'createdTo', '')::date, v_today), v_today);
  v_from date := coalesce(nullif(p_filters ->> 'createdFrom', '')::date, date_trunc('month', v_to)::date);
  v_dept uuid := nullif(p_filters ->> 'departmentId', '')::uuid;
  v_owner uuid := nullif(p_filters ->> 'ownerId', '')::uuid;
  v_start timestamptz := v_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (v_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_ids uuid[];
  v_records timestamptz := private.sp_records_from()::timestamp at time zone 'Asia/Kolkata';
begin
  if v_from > v_to then raise exception 'VALIDATION_ERROR: The first day must not be after the last day or in the future.' using errcode = 'P0001'; end if;
  if v_to - v_from > 366 then raise exception 'VALIDATION_ERROR: Choose at most one year.' using errcode = 'P0001'; end if;
  -- the people of the Sales teams whose performance the caller may see: the same rule as the Sales performance page
  select coalesce(array_agg(p.id), '{}') into v_ids
    from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
   where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and (v_owner is null or p.id = v_owner)
     and (v_dept is null or private.base_department(p.department_id) = private.base_department(v_dept)) and private.perf_visible(p.id, p.department_id);

  return (
    with up as (
      select b.uploaded_by as pid, sum(b.created_count) as n from public.lead_upload_batches b
       where b.uploaded_by = any (v_ids) and b.created_at >= v_start and b.created_at < v_end group by 1),
    -- the contact history of a lead is part of the evaluation from v_records: what was written there before is added here, each lead once; the calls always
    logged as materialized (
      select i.created_by as pid, i.customer_id, private.croc_number_key(c.phone) as phone, count(*) filter (where i.channel = 'CALL' and i.outcome = 'CONNECTED') as calls,
             bool_or(i.occurred_at >= v_records) as scored
        from public.lead_interactions i join public.customers c on c.id = i.customer_id
       where i.created_by = any (v_ids) and i.occurred_at >= v_start and i.occurred_at < v_end and i.outcome in ('CONNECTED', 'REPLIED', 'MET') group by 1, 2, 3),
    dialled as materialized (
      select distinct w.pid, private.croc_number_key(k.phone_number) as phone from (select distinct pid from logged) w cross join lateral private.croc_person_calls(w.pid, v_start, v_end) k
       where k.call_type = 'outgoing' and k.connected),
    more as (
      select l.pid, sum(l.calls) as calls, count(distinct coalesce(l.phone, l.customer_id::text)) filter (where
               not exists (select 1 from logged s where s.scored and s.pid = l.pid and coalesce(s.phone, s.customer_id::text) = coalesce(l.phone, l.customer_id::text))
           and not exists (select 1 from dialled d where d.pid = l.pid and d.phone = l.phone)
           and not exists (select 1 from public.lead_pitch_history h where h.customer_id = l.customer_id and h.created_by = l.pid and h.created_at >= v_start and h.created_at < v_end)
           and not exists (select 1 from public.lead_conversations n where n.customer_id = l.customer_id and n.created_by = l.pid and n.source = 'MANUAL' and n.created_at >= v_start and n.created_at < v_end)
           and not exists (select 1 from public.lead_visits v where v.lead_id = l.customer_id and v.employee_id = l.pid and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED')
                              and v.completed_at >= v_start and v.completed_at < v_end)
           and not exists (select 1 from public.ba_contacts b join public.ba_contact_events e on e.contact_id = b.id
                            where b.lead_id = l.customer_id and e.actor_id = l.pid and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end)
           and not exists (select 1 from public.ba_contacts b join public.ba_demos d on d.contact_id = b.id
                            where b.lead_id = l.customer_id and d.assigned_to = l.pid and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
                              and d.starts_at >= v_start and d.starts_at < v_end)) as leads
        from logged l group by l.pid),
    -- demos: booked in the period, and held in the period; of the person who gave it, who booked it (a Sales Executive books for a Business Associate; the evaluation does not count that) or whose lead it was as the Telecaller
    demos as materialized (
      select distinct w.pid, d.id, d.created_at >= v_start and d.created_at < v_end as booked,
             d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null and d.starts_at >= v_start and d.starts_at < v_end as given
        from public.ba_demos d join public.ba_contacts b on b.id = d.contact_id
        cross join lateral (values (d.assigned_to), (d.booked_by), (b.telecaller_id)) w (pid)
       where ((d.created_at >= v_start and d.created_at < v_end) or (d.starts_at >= v_start and d.starts_at < v_end)) and d.status <> 'CANCELLED' and w.pid = any (v_ids)),
    shown as (select d.pid, (count(*) filter (where d.booked))::integer as n, (count(*) filter (where d.given))::integer as given from demos d group by d.pid),
    r as materialized (
      select p.id, p.full_name, t.name as team, coalesce(u.n, 0) as uploaded, (f.figures ->> 'leadsAssigned')::integer as assigned,
             (f.figures ->> 'leadsContacted')::integer + coalesce(m.leads, 0) as contacted, coalesce((f.figures ->> 'callsConnected')::integer, m.calls, 0) as calls,
             (f.figures ->> 'productsPitched')::integer as pitched, coalesce(s.n, 0) as demos, coalesce(s.given, 0) as demos_done,
             (f.figures ->> 'quotationsCreated')::integer as quotations, (f.figures ->> 'conversions')::integer as won, (f.figures ->> 'leadsLost')::integer as lost,
             (f.figures ->> 'conversionRate')::numeric as rate, (f.figures ->> 'verifiedRevenue')::numeric as revenue
        from private.sp_figures(v_ids, v_from, v_to) f join public.profiles p on p.id = f.profile_id join public.teams t on t.id = p.team_id
        left join up u on u.pid = p.id left join more m on m.pid = p.id left join shown s on s.pid = p.id)
    select jsonb_build_object('report', 'ACTIVITY', 'restricted', false, 'from', v_from, 'to', v_to,
      'rows', coalesce((select jsonb_agg(jsonb_build_object('key', r.id, 'name', r.full_name, 'team', r.team, 'uploaded', r.uploaded, 'assigned', r.assigned, 'contacted', r.contacted, 'calls', r.calls,
                 'pitched', r.pitched, 'demosScheduled', r.demos, 'demosCompleted', r.demos_done, 'quotations', r.quotations, 'won', r.won, 'lost', r.lost, 'conversionPct', r.rate, 'revenue', r.revenue)
                 order by r.won desc, r.contacted desc, lower(r.full_name), r.id) from r), '[]'::jsonb),
      -- a sale or a demo that two people worked on counts for each of them, and once here
      'totals', (select jsonb_build_object('uploaded', coalesce(sum(r.uploaded), 0), 'assigned', coalesce(sum(r.assigned), 0), 'contacted', coalesce(sum(r.contacted), 0), 'calls', coalesce(sum(r.calls), 0),
                          'pitched', coalesce(sum(r.pitched), 0), 'demosScheduled', (select count(distinct d.id) from demos d where d.booked), 'demosCompleted', (select count(distinct d.id) from demos d where d.given),
                          'quotations', coalesce(sum(r.quotations), 0), 'lost', coalesce(sum(r.lost), 0)) from r)
             || (select jsonb_build_object('won', coalesce(sum(s.step), 0), 'revenue', coalesce(sum(s.amount), 0)) from private.sp_sales(v_from, v_to) s where s.people && v_ids)));
end $$;
revoke all on function private.sales_activity_report(jsonb) from public, anon, authenticated;
