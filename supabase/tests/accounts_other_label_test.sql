-- =============================================================================
-- Accounts: the name of the "Other" card (migration 20270428000200). Re-uses the users of rls_test.sql (sa, acc_m, dh_wab).
-- Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts: renaming the Other card'

begin;
reset role;
-- an earlier suite re-applies older finance functions: bring rounds 2, 3 and 4 back (each safe to run twice)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
\i supabase/migrations/20270423000100_accounts_desk_all_staff.sql
\i supabase/migrations/20270428000200_accounts_other_label.sql
\i supabase/migrations/20270428000200_accounts_other_label.sql
delete from accounts_display_labels;

select test.login('acc_m');
select test.check(accounts_other_label() = 'Other', 'the card is called Other until it is renamed');
select test.check(accounts_other_label_save('  Miscellaneous   income ') = 'Miscellaneous income', 'an accountant renames it (trimmed, spaces collapsed)');
select test.check(accounts_other_label() = 'Miscellaneous income', 'the new name is stored');
select test.check((select count(*) = 1 from jsonb_array_elements(accounts_finance_by_department()) x where (x ->> 'isOther')::boolean and x ->> 'slug' = 'other'),
  'the Other bucket (identifier and amounts) is unchanged by the rename: the name is only a display label');

do $$ begin
  begin perform accounts_other_label_save('x'); raise exception 'TEST FAILED: a one-letter name was accepted';
  exception when others then if sqlerrm not like 'VALIDATION_ERROR%' then raise; end if; end;
  begin perform accounts_other_label_save(repeat('a', 41)); raise exception 'TEST FAILED: a 41-letter name was accepted';
  exception when others then if sqlerrm not like 'VALIDATION_ERROR%' then raise; end if; end;
  begin perform accounts_other_label_save('<b>Other</b>'); raise exception 'TEST FAILED: markup was accepted';
  exception when others then if sqlerrm not like 'VALIDATION_ERROR%' then raise; end if; end;
end $$;
select test.check(accounts_other_label() = 'Miscellaneous income', 'refused names change nothing');

-- someone outside the Accounts desk can read the name but not change it
select test.login('dh_wab');
select test.check(accounts_other_label() = 'Miscellaneous income', 'every signed-in person sees the stored name (Super Admin figures use the same name)');
do $$ begin
  begin perform accounts_other_label_save('Hacked'); raise exception 'TEST FAILED: a Sales head renamed the card';
  exception when others then if sqlerrm not like 'FORBIDDEN%' then raise; end if; end;
end $$;
-- no direct table access (as the signed-in role)
set local role authenticated;
do $$ begin
  begin perform 1 from public.accounts_display_labels; raise exception 'TEST FAILED: the table is readable directly';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- audited with before and after
select test.login('sa');
reset role;
select test.check((select metadata -> 'before' ->> 'label' = 'Other' and metadata -> 'after' ->> 'label' = 'Miscellaneous income'
                     from audit_logs where action = 'OTHER_LABEL_EDITED' order by created_at desc limit 1), 'the rename is audited with the old and the new name');

\echo '=== ACCOUNTS OTHER LABEL TESTS PASSED ==='
rollback;
