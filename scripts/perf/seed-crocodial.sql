-- Load test data for the Crocodial call and lead lists: 5 connections, every test person mapped on each (about 140 mappings), about
-- 2,000,000 calls over the last 365 days and 300,000 leads, 10% of them linked to CRM leads. Run AFTER supabase/tests/rls_test.sql has created
-- the test organization. For a scratch database only. See docs/architecture/PERFORMANCE_BASELINE.md.
-- Usage: psql -d <scratch db> -f scripts/perf/seed-crocodial.sql
set session_replication_role = replica;
delete from public.crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_LOADTEST%';
insert into public.crocodial_connections (name, credential_ref, enabled, timezone)
select 'Load ' || g, 'CROCODIAL_TOKEN_LOADTEST_' || g, true, 'Asia/Kolkata' from generate_series(1, 5) g;
insert into public.crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select c.id, 1000 + row_number() over (partition by c.id order by p.id), p.full_name, p.id, coalesce(p.department_id, (select id from public.departments order by slug limit 1)), 'SALES',
       'APPROVED', now() - interval '400 days', now() - interval '400 days'
  from public.crocodial_connections c cross join public.profiles p
 where c.credential_ref like 'CROCODIAL_TOKEN_LOADTEST%';
insert into public.crocodial_ext_leads (connection_id, external_id, name, phone_number, company, city, status, source, assigned_to_ext, called, next_followup_at, last_interaction_at, external_created_at, external_updated_at)
select c.id, g, 'Load Lead ' || g, '+9198' || lpad((g % 100000000)::text, 8, '0'), 'Company ' || (g % 5000), 'City ' || (g % 200),
       (array['new', 'interested', 'callback', 'not interested', 'converted'])[1 + g % 5], 'web', 1001 + g % 28, g % 3 <> 0,
       case when g % 4 = 0 then now() + ((g % 20) - 10 || ' days')::interval end, now() - ((g % 300) || ' days')::interval,
       now() - ((g % 365) || ' days')::interval, now() - ((g % 300) || ' days')::interval
  from public.crocodial_connections c, generate_series(1, 60000) g
 where c.credential_ref like 'CROCODIAL_TOKEN_LOADTEST%';
insert into public.crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select c.id, g, 1001 + g % 28, case when g % 5 = 0 then null else 1 + g % 60000 end, '+9198' || lpad((g % 100000000)::text, 8, '0'), 'Contact ' || (g % 9000),
       (array['outgoing', 'outgoing', 'outgoing', 'incoming', 'missed'])[1 + g % 5], now() - (g % 525600 || ' minutes')::interval, (g * 7) % 600, g % 3 <> 0
  from public.crocodial_connections c, generate_series(1, 400000) g
 where c.credential_ref like 'CROCODIAL_TOKEN_LOADTEST%';
insert into public.crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, department_id, external_status)
select c.id, g, (select id from public.customers order by id offset (g % (select count(*) from public.customers)) limit 1), 'LINKED',
       (select id from public.departments order by slug limit 1), 'interested'
  from public.crocodial_connections c, generate_series(1, 6000) g
 where c.credential_ref like 'CROCODIAL_TOKEN_LOADTEST%';
insert into public.crocodial_sync_state (connection_id, resource, checkpoint, last_full_at, last_ok_at, last_run_at)
select c.id, r, now(), now(), now(), now() from public.crocodial_connections c, unnest(array['leads', 'call-logs', 'followups', 'remarks']) r
 where c.credential_ref like 'CROCODIAL_TOKEN_LOADTEST%' on conflict do nothing;
set session_replication_role = origin;
analyze public.crocodial_ext_calls;
analyze public.crocodial_ext_leads;
analyze public.crocodial_crm_lead_links;
analyze public.crocodial_employee_mappings;
