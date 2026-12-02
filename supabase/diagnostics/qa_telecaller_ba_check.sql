-- QA Telecaller -> QA Business Associate check.  READ-ONLY: one SELECT, changes nothing. Run it on the STAGING project only (it names the
-- qa.* test accounts made by scripts/seed-test-accounts.mjs). Paste the whole file into the Supabase SQL editor and press Run.
-- Says whether migration 20270327000100_ba_sales_pipeline.sql has run, shows both QA accounts (id, role, Sales role, department, team), every
-- Business Associate a QA Telecaller hand-over can go to, and each QA Telecaller lead with its call status and who has it now.
-- A hand-over with no Business Associate chosen goes to an active BA of the Telecaller's department (real Business Associates first, then the
-- one with the fewest open contacts). When "BAs a hand-over can reach" lists only QA Business Associate, every QA Telecaller lead goes there.
with qa as (select p.* from public.profiles p where lower(p.email) in ('qa.telecaller@example.com', 'qa.business.associate@example.com'))
select 'migration 20270327000100' as item,
       case when exists (select 1 from pg_proc where proname = 'ba_contact_log') and exists (select 1 from pg_trigger where tgname = 'ba_demos_tell_telecaller')
            then 'OK' else 'MISSING - run 20270327000100_ba_sales_pipeline.sql' end as detail
union all
select 'account ' || q.email,
       format('id %s | %s | role %s | Sales role %s | department %s | team %s | %s', q.id, q.full_name, q.role, coalesce(q.sales_sub_role, '-'),
              coalesce((select d.name from public.departments d where d.id = q.department_id), '-'),
              coalesce((select t.name from public.teams t where t.id = q.team_id), '-'), q.status)
  from qa q
union all
select 'BAs a hand-over can reach',
       coalesce((select string_agg(format('%s <%s>%s', p.full_name, p.email, case when p.sales_sub_role = 'BUSINESS_ASSOCIATE' then '' else ' (not a Business Associate role)' end), '; ' order by p.full_name)
                   from public.profiles p
                  where private.ba_eligible(p.id)
                    and p.department_id = (select department_id from qa where lower(email) = 'qa.telecaller@example.com')), 'NONE - add a Business Associate to the department')
union all
select 'lead ' || coalesce(l.company, l.name),
       format('lead id %s | %s | call status %s | %s', l.id, coalesce(initcap(l.lead_temperature), 'no temperature'), coalesce(l.call_status, '-'),
              coalesce('handed over to ' || (select p.full_name from public.profiles p where p.id = c.assigned_to) || ' on ' || to_char(c.assigned_at, 'DD Mon YYYY')
                       || ' (contact ' || c.id || ', stage ' || c.stage || ')',
                       case when l.call_status = 'INTERESTED' then 'NOT handed over yet: QA Telecaller presses Convert on it'
                            else 'not qualified yet (call status is not Interested)' end))
  from public.customers l
  left join public.ba_contacts c on c.lead_id = l.id
 where l.owner_id = (select id from qa where lower(email) = 'qa.telecaller@example.com') and l.lifecycle_stage = 'LEAD';
