-- Accounts desk check.  READ-ONLY: one SELECT, changes nothing. Paste the whole file into the Supabase SQL editor, put the login e-mail of an
-- Accounts employee in place of <accountant login e-mail>, and press Run.
-- Says whether the Accounts desk migrations have run and whether that employee sees Customers, GST, manual income and the Other "+"
-- (docs/ACCOUNTS_DESK.md). Expected: the functions line 24, the round-2 line 2 / 9, the round-3 line 4 / 10, the round-4 line 3 / 1, and OK on
-- every other line. Works before and after the migrations.
with me as (select lower('<accountant login e-mail>') as email)
select 'migration 20270323000100: tables' as check_item,
       case when (select count(*) from pg_tables where schemaname = 'public'
                   and tablename in ('accounts_desk_members', 'manual_income_entries', 'gst_payment_records')) = 3
            then 'OK' else 'MISSING - run 20270323000100_accounts_desk.sql' end as result
union all
select 'migration 20270323000100: expense side column',
       case when exists (select 1 from information_schema.columns where table_schema = 'public'
                          and table_name = 'department_expenses' and column_name = 'division')
            then 'OK' else 'MISSING - run 20270323000100_accounts_desk.sql' end
union all
select 'migration 20270323000100: functions (expect 24)',
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where (n.nspname = 'public' and p.proname in ('accounts_desk_me', 'accounts_desk_set_member', 'accounts_manual_income_add',
                 'accounts_manual_income_void', 'accounts_manual_income_list', 'accounts_desk_finance_summary', 'accounts_desk_finance_trend',
                 'accounts_desk_department_income', 'accounts_desk_expense_categories', 'accounts_desk_expenses', 'accounts_desk_set_expense_side',
                 'accounts_desk_add_expense', 'accounts_desk_update_expense', 'accounts_gst_list', 'accounts_gst_history',
                 'accounts_gst_record_payment', 'accounts_gst_void_payment', 'accounts_desk_customers', 'accounts_desk_customer_history'))
            or (n.nspname = 'private' and p.proname in ('is_accounts_desk', 'require_accounts_desk', 'desk_gst_invoices',
                 'desk_customer_orders', 'desk_department_sides')))
union all
select 'migration 20270421000100 (round 2): columns and functions (expect 2 / 9)',
       (select count(*)::text from information_schema.columns where table_schema = 'public'
         and ((table_name = 'department_expenses' and column_name = 'is_other') or (table_name = 'manual_income_entries' and column_name = 'client_name')))
       || ' / ' ||
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where (n.nspname = 'public' and p.proname in ('accounts_manual_income_record', 'accounts_gst_invoices', 'accounts_desk_record_expense',
                 'accounts_desk_edit_expense'))
            or (n.nspname = 'private' and p.proname in ('manual_income_active', 'other_expenses', 'desk_invoice_rows', 'desk_set_expense_other',
                 'dashboard_company_overview_base')))
union all
select 'migration 20270422000100 (round 3): columns and functions (expect 4 / 10)',
       (select count(*)::text from information_schema.columns where table_schema = 'public'
         and ((table_name = 'manual_income_entries' and column_name in ('title', 'edit_count'))
              or (table_name = 'department_expenses' and column_name in ('payment_method', 'document_id'))))
       || ' / ' ||
       -- distinct names: 20270423000100 adds a second accounts_other_save (with the party)
       (select count(distinct p.proname)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('accounts_other_save', 'accounts_other_transactions', 'accounts_other_history', 'accounts_gst_register',
               'accounts_customer_ledger', 'finance_document_begin_upload', 'finance_document_pending_upload', 'finance_document_complete_upload',
               'finance_document_abort_upload', 'finance_document_download'))
union all
select 'migration 20270423000100 (round 4, every Accounts staff member): columns and functions (expect 3 / 1)',
       (select count(*)::text from information_schema.columns where table_schema = 'public'
         and ((table_name = 'manual_income_entries' and column_name in ('category', 'customer_id'))
              or (table_name = 'department_expenses' and column_name = 'paid_to')))
       || ' / ' ||
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'accounts_manual_income_save')
union all
select 'The accountant''s profile', coalesce((select 'found: ' || p.full_name || ', status ' || p.status || ', department ' || coalesce(d.slug, 'none')
                                      from public.profiles p left join public.departments d on d.id = p.department_id, me
                                     where lower(p.email) = me.email), 'NOT FOUND - check the e-mail')
union all
select 'The accountant is an ACTIVE Accounts member',
       case when exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id, me
                          where lower(p.email) = me.email and p.status = 'ACTIVE' and d.slug = 'accounts')
            then 'OK' else 'NO - the desk only works for an active Accounts profile' end
union all
select 'The accountant has the Accounts tools (Customers, GST, manual income, Other)',
       case when to_regclass('public.accounts_desk_members') is null then 'MISSING - run the migrations first'
            -- since 20270423000100 every active Accounts Team Head / Team Member has them; before it, only the accountants on the desk list
            when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'department_expenses' and column_name = 'paid_to')
                 and exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id, me
                              where lower(p.email) = me.email and p.status = 'ACTIVE' and d.slug = 'accounts' and p.role in ('TEAM_HEAD', 'TEAM_MEMBER'))
            then 'OK'
            -- read dynamically, so this script also runs before the migration
            when (xpath('/row/n/text()', query_to_xml(format(
                   'select count(*) as n from public.accounts_desk_members m join public.profiles p on p.id = m.profile_id where lower(p.email) = %L',
                   (select email from me)), false, true, '')))[1]::text::int > 0
            then 'OK'
            when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'department_expenses' and column_name = 'paid_to')
            then 'NO - run 20270423000100_accounts_desk_all_staff.sql (it gives every Accounts staff member the tools)'
            else 'NO - only Accounts Team Heads and Team Members have them (not the Department Head)' end;
