-- Takes away what meeting_fixtures.sql made.
reset role;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'DN %');
delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title like 'DN %');
delete from public.ba_demos where title like 'DN %';
delete from public.ba_contact_events where contact_id in (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name in ('DN One', 'DN Two'));
delete from public.ba_contacts where lead_id in (select id from public.customers where name in ('DN One', 'DN Two'));
delete from public.customers where name in ('DN One', 'DN Two');
set session_replication_role = origin;
