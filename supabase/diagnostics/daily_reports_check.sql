-- =============================================================================
-- Daily Reports: which database update is missing? (READ ONLY - changes nothing, safe on production)
-- Paste into the Supabase SQL editor and run. Every row with ok = false names the migration that created that object.
-- The fix for every Daily Reports row is ONE file: supabase/migrations/20270407000100_daily_reports_repair.sql (safe to run twice; keeps
-- every report). A row of ANOTHER module that is false (Operations Head departments, AI Studio) must be run first; the repair stops and names it.
-- =============================================================================
select x.feature, x.object, x.run_migration, x.ok
from (values
  ('Work reports (base)',                 'table work_reports',                        '20261213000100_work_reports.sql',
     to_regclass('public.work_reports') is not null),
  ('Two-level review',                    'column work_reports.tl_status',             '20261217000100_reports_two_level_approval.sql',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_reports' and column_name = 'tl_status')),
  ('Weekly routing to Operations Head',   'function private.report_oh_ids',            '20261230000200_weekly_report_operations_routing.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'report_oh_ids')),
  ('Operations Head departments',         'table operations_head_departments',         '20261218000100_operations_head_creation.sql',
     to_regclass('public.operations_head_departments') is not null),
  ('Daily report form (word limits)',     'function private.report_word_max',          '20270312000100_daily_report_form.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'report_word_max')),
  ('AI Studio daily reports',             'table ai_studio_daily_reports',             '20270105000100_ai_studio.sql',
     to_regclass('public.ai_studio_daily_reports') is not null),
  ('Previous Reports / My Reports',       'table daily_report_revisions',              '20270326000100_daily_report_previous_reports.sql',
     to_regclass('public.daily_report_revisions') is not null),
  ('Previous Reports / My Reports',       'column work_reports.edit_count',            '20270326000100_daily_report_previous_reports.sql',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_reports' and column_name = 'edit_count')),
  ('Previous Reports / My Reports',       'function public.work_reports_previous',     '20270326000100_daily_report_previous_reports.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'work_reports_previous')),
  ('Department Reports (the error)',      'function public.daily_reports_hierarchy',   '20270401000100_daily_report_direct_visibility.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'daily_reports_hierarchy')),
  ('Full report view',                    'function public.daily_report_view',         '20270401000100_daily_report_direct_visibility.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'daily_report_view')),
  ('Department Head lookup',              'function private.report_heads_of',          '20270401000100_daily_report_direct_visibility.sql',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'report_heads_of'))
) as x(feature, object, run_migration, ok)
order by x.ok, x.run_migration;

-- Existing reports (note these numbers before and after running the migrations: they must not go down)
select count(*) as work_reports_total,
       count(*) filter (where status <> 'DRAFT') as submitted_reports,
       max(report_date) as latest_report_date
  from public.work_reports;
