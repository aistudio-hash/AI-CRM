-- =============================================================================
-- Amuwa Design Studio's stored invoices (migration 20270722000100; docs/DESIGN_STUDIO_INVOICES.md): only that department's head and the Super Admin;
-- what a file may be; listed only when its upload completed; nothing replaces an earlier file; deleting. Uses people of rls_test.sql. Own records only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Design Studio invoices'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270722000100_design_studio_invoices.sql
\i supabase/migrations/20270722000100_design_studio_invoices.sql
delete from design_studio_invoices;
-- one Department Head per department: an earlier suite's Design Studio head when there is one, otherwise a new one
select test.create_auth_user('dsi_head', 'dsi.head@example.com', '{"full_name":"DSI Head"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('designstudio')))
 where not exists (select 1 from profiles where department_id = test.dept('designstudio') and role = 'DEPARTMENT_HEAD' and status not in ('REVOKED', 'REJECTED'));
update profiles set status = 'ACTIVE' where department_id = test.dept('designstudio') and role = 'DEPARTMENT_HEAD' and status not in ('REVOKED', 'REJECTED', 'ACTIVE');
select id as head from profiles where department_id = test.dept('designstudio') and role = 'DEPARTMENT_HEAD' and status = 'ACTIVE' order by created_at limit 1 \gset
select test.create_auth_user('dsi_member', 'dsi.member@example.com', '{"full_name":"DSI Member"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('designstudio', 'General')));
create or replace function test.dsi_as(p uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false) $$;
create or replace function test.dsi_status(p text) returns text language sql security definer as $$ select status from public.design_studio_invoices where id = p::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

set role authenticated;
\echo '   who'
select test.must_fail('select * from design_studio_invoices', 'the table itself is closed', 'permission denied');
select test.login(n), test.must_fail('select ds_invoices_list()', n || ' cannot list them', 'FORBIDDEN'),
  test.must_fail($$select ds_invoice_begin_upload('A', null, null, null, 'a.pdf', 'application/pdf', 10)$$, n || ' cannot upload', 'FORBIDDEN')
  from unnest(array['dsi_member', 'dh_wab', 'dh_acc', 'hr_head', 'tm_a']) n;
select test.login('sa');
select test.check(ds_invoices_list() = '{"rows": [], "total": 0}', 'the Super Admin may');

\echo '   what'
select test.dsi_as(:'head');
select test.must_fail($$select ds_invoice_begin_upload(' ', null, null, null, 'a.pdf', 'application/pdf', 10)$$, 'a title is needed', 'VALIDATION_ERROR');
select test.must_fail($$select ds_invoice_begin_upload('A', null, null, null, 'a.svg', 'image/svg+xml', 10)$$, 'another type is refused', 'VALIDATION_ERROR');
select test.must_fail($$select ds_invoice_begin_upload('A', null, null, null, 'a.pdf', 'application/pdf', 10485761)$$, 'more than 10 MB is refused', 'VALIDATION_ERROR');
select (ds_invoice_begin_upload(' January ', ' DS-1 ', '', '2027-01-02', 'Invoice.pdf', 'application/pdf', 10)).id as a \gset
select (ds_invoice_begin_upload('February', null, 'Client B', null, 'Invoice.pdf', 'application/pdf', 10)).id as b \gset
select test.check(ds_invoices_list() ->> 'total' = '0', 'not listed before the upload completed');
select test.login('sa');
select test.must_fail(format('select ds_invoice_complete_upload(%L, 10)', :'a'), 'nobody else completes it', 'NOT_FOUND');
select test.dsi_as(:'head');
select ds_invoice_complete_upload(:'a', 12, 'e'), ds_invoice_complete_upload(:'a', 12, 'e'), ds_invoice_complete_upload(:'b', 10);
select test.check(ds_invoices_list() ->> 'total' = '2' and ds_invoices_list('ds-1') #>> '{rows,0,title}' = 'January' and ds_invoices_list('client b') ->> 'total' = '1', 'two files of the same name are two invoices; found by number and client');
select test.check(not (ds_invoices_list() #> '{rows,0}' ? 'storage_path'), 'the list never shows where a file is stored');

\echo '   delete'
select test.login('dsi_member');
select test.must_fail(format('select ds_invoice_open(%L)', :'a'), 'a member of the department cannot open one', 'FORBIDDEN');
select test.must_fail(format('select ds_invoice_delete(%L)', :'a'), 'nor delete one', 'FORBIDDEN');
select test.dsi_as(:'head');
select ds_invoice_delete(:'a');
select test.check(ds_invoices_list() ->> 'total' = '1' and test.dsi_status(:'a') = 'DELETED', 'deleted: gone from the list, the other stays');
select test.must_fail(format('select ds_invoice_open(%L)', :'a'), 'and cannot be opened', 'NOT_FOUND');
select test.must_fail(format('select ds_invoice_delete(%L)', :'a'), 'nor deleted twice', 'NOT_FOUND');
reset role;
select test.check((select count(*) from audit_logs where entity_id = :'a' and action in ('DESIGN_INVOICE_UPLOADED', 'DESIGN_INVOICE_DELETED')) = 2, 'the upload and the deletion are in the audit log, once each');
update profiles set status = 'SUSPENDED' where id = :'head';
set role authenticated;
select test.dsi_as(:'head');
select test.must_fail('select ds_invoices_list()', 'a suspended head is refused', 'FORBIDDEN|suspended|active');
reset role;
update profiles set status = 'ACTIVE' where id = :'head';
delete from design_studio_invoices;
\echo '=== DESIGN STUDIO INVOICES TESTS PASSED ==='
