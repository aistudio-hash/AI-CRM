-- =============================================================================
-- Appointo prerequisites (READ ONLY: it only reads the catalog and changes nothing; safe on any database).
-- Paste the whole file into the Supabase SQL editor and run it. One row per migration that Appointo
-- (20270423000100_appointo_hybrid_allocation.sql, then 20270423000200_appointo_crocodial_scheduled.sql) builds on: "run" or "MISSING".
-- Run every MISSING file, oldest first, one whole file at a time, then the two Appointo files in order. Every migration is safe to run again.
-- It checks the real objects, not supabase_migrations.schema_migrations (migrations pasted by hand are not recorded there).
-- (migration_full_audit.sql stops at the December 2026 migrations, so it cannot see these.)
-- =============================================================================
with need(migration, kind, schema_name, object_name) as (values
  ('20270304000100_crocodial_crm_lead_links.sql',                  'table',    'public',  'crocodial_crm_lead_links'),
  ('20270307000100_crocodial_ceo_connections.sql',                 'function', 'private', 'croc_require_manager'),
  ('20270312000100_employee_review_cycles.sql',                    'table',    'public',  'office_holidays'),
  ('20270316000100_demo_pipeline_booking.sql',                     'function', 'public',  'demo_slots'),
  ('20270317000100_demo_pipeline_runtime.sql',                     'function', 'private', 'demo_rematch_pick'),
  ('20270327000100_telecaller_ba_sync.sql',                        'function', 'private', 'ba_sync_lead'),
  ('20270403000300_ba_research_jobs.sql',                          'table',    'public',  'ba_research_jobs'),
  ('20270403000500_ba_research_pitch.sql',                         'table',    'public',  'ba_research_pitch'),
  ('20270411000200_ba_handover_business_associates_only.sql',      'function', 'private', 'ba_handover_eligible'),
  ('20270412000100_field_lead_quick_capture_and_ceo_assign.sql',   'table',    'public',  'field_lead_captures'),
  ('20270413000100_crocodial_demo_ready_handover.sql',             'function', 'private', 'croc_demo_ready_close'),
  ('20270419000100_demo_allocation_and_ba_availability.sql',       'function', 'private', 'demo_rank_facts'),
  ('20270419000100_demo_allocation_and_ba_availability.sql',       'table',    'public',  'demo_allocations'),
  ('20270422000100_demo_ready_ba_own_lead.sql',                   'function', 'private', 'ba_own_lead_demo_required'),
  ('20270423000100_appointo_hybrid_allocation.sql (Appointo 1)',   'function', 'private', 'demo_presenter_of'),
  ('20270423000200_appointo_crocodial_scheduled.sql (Appointo 2)', 'function', 'public',  'croc_schedule_book'))
select n.migration,
       case when (n.kind = 'table' and to_regclass(n.schema_name || '.' || n.object_name) is not null)
              or (n.kind = 'function' and exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                                                  where s.nspname = n.schema_name and p.proname = n.object_name))
            then 'run' else 'MISSING' end as state,
       n.schema_name || '.' || n.object_name as checked_object
  from need n
 order by n.migration;
