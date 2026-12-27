-- Two made-up clients of a Business Associate with their demos, for the AI Meeting Summary and Meeting Assistant tests. (demo_meeting_notes_test.sql removes its own at its end.) Removed by meeting_fixtures_remove.sql.
\i supabase/tests/meeting_fixtures_remove.sql
set session_replication_role = replica;
insert into public.customers (owner_id, team_id, department_id, name, company, phone, lifecycle_stage)
select test.id('pf_ba'), test.team('mpillar', 'Sales'), test.dept('mpillar'), n, co, ph, 'LEAD' from (values ('DN One', 'DN Foods', '9899200001'), ('DN Two', 'DN 100% Tiles', '9899200002')) v(n, co, ph);
insert into public.ba_contacts (lead_id, department_id, team_id, assigned_to, assigned_at)
select l.id, test.dept('mpillar'), test.team('mpillar', 'Sales'), test.id('pf_ba'), now() - interval '50 days' from public.customers l where l.name in ('DN One', 'DN Two');
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by)
select c.id, v.t, v.s, v.s + interval '10 minutes', 'ONLINE', test.id('pf_ba'), v.st, test.id('pf_ba')
  from (values ('DN One', 'DN held', now() - interval '20 minutes', 'COMPLETED'), ('DN Two', 'DN off', now() - interval '1 day', 'CANCELLED')) v(n, t, s, st)
  join public.customers l on l.name = v.n join public.ba_contacts c on c.lead_id = l.id;
insert into public.meetings (kind, title, host_id, starts_at, ends_at, mode, meet_link, status, booked_via, source_type, source_id)
select 'DEMO', d.title, d.assigned_to, d.starts_at, d.ends_at, 'GOOGLE_MEET', 'https://meet.google.com/' || case d.title when 'DN held' then 'aaa-aaaa-aaa' else 'ddd-dddd-ddd' end, 'SCHEDULED', 'SYSTEM', 'ba_demo', d.id from public.ba_demos d where d.title in ('DN held', 'DN off');
set session_replication_role = origin;
