-- =============================================================================
-- Architecture optimisation, part 1 (docs/architecture/ARCHITECTURE_AUDIT.md: CROC-02, CROC-05, DB-01). Three small changes; no data is
-- touched, no rule about who may see or change anything is changed. Safe to run twice; pasteable in the SQL editor.
--
-- 1. croc_sync_due: the connections that are due come back OLDEST SYNC FIRST (it was: in the order the connections were created). A scheduled
--    run has a time budget; with a fixed order the same accounts were always first and the last ones were the ones cut off when time ran
--    out. Which connections are due is decided exactly as before (the body is the one from 20270307000100; only the ORDER BY differs).
--
-- 2. The index on a lead's calls. 20270304000100 and 20270322000100 both meant to replace crocodial_ext_calls_lead (connection, lead) with
--    (connection, lead, call time, newest first), but used `create index if not exists` with the SAME name as the index that already existed,
--    so nothing was created. The new index gets its own name; the old one, a prefix of it, is then dropped. It serves "this lead's calls,
--    newest first" (the lead page's Crocodial activity, the last-call column and filter of the leads list) without sorting.
--    The tables are small today, so a plain CREATE INDEX (a short write lock on that one table) is used: CREATE INDEX CONCURRENTLY cannot run
--    inside the SQL editor's transaction.
--
-- 3. daily_report_revisions_report_idx is an exact copy of the index the UNIQUE constraint daily_report_revisions_source_report_id_revision_key
--    already keeps on the same columns in the same order. The copy only costs disk and a second index write on every insert; every query it
--    served is served by the constraint's index. Only the plain copy is dropped, never the constraint, and only after checking in the catalog
--    that the two really are the same. To put it back: re-run its `create index` from the migration that first made it.
--    (Three other pairs that look alike, on chat_messages, customer_documents and hr_letter_templates, differ in sort direction of the last
--    column and are deliberately left alone.)
-- =============================================================================

-- 1 ---------------------------------------------------------------------------
create or replace function public.croc_sync_due(p_min_interval interval default interval '15 minutes', p_connection uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'credentialRef', c.credential_ref, 'timezone', c.timezone, 'tokenCiphertext', c.token_ciphertext)
                            -- never synced first, then the one whose last run is oldest; the creation order only breaks ties
                            order by (select max(s.last_run_at) from public.crocodial_sync_state s where s.connection_id = c.id) asc nulls first, c.created_at), '[]'::jsonb)
    from public.crocodial_connections c
   where private.croc_connection_syncable(c.id)
     and (p_connection is null or c.id = p_connection)
     and (p_connection is not null
          or not exists (select 1 from public.crocodial_sync_state s where s.connection_id = c.id and s.last_run_at > now() - p_min_interval and s.next_page is null)
          or exists (select 1 from public.crocodial_sync_state s where s.connection_id = c.id and s.next_page is not null)
          or (c.refresh_requested_at is not null
              and c.refresh_requested_at > coalesce((select min(s.last_run_at) from public.crocodial_sync_state s where s.connection_id = c.id), '-infinity'::timestamptz)))
$$;
revoke all on function public.croc_sync_due(interval, uuid) from public, anon, authenticated;
grant execute on function public.croc_sync_due(interval, uuid) to service_role;

-- 2 ---------------------------------------------------------------------------
create index if not exists crocodial_ext_calls_lead_recent on public.crocodial_ext_calls (connection_id, lead_ext, call_at desc) where lead_ext is not null;
drop index if exists public.crocodial_ext_calls_lead;

-- 3 ---------------------------------------------------------------------------
do $$
declare
  pair text[];
begin
  foreach pair slice 1 in array array[
    array['daily_report_revisions_report_idx', 'daily_report_revisions_source_report_id_revision_key']] loop
    -- only when the constraint's index is really there and really the same (columns, order, expressions, condition): otherwise keep the copy
    if exists (
      select 1
        from pg_catalog.pg_index a
        join pg_catalog.pg_class ca on ca.oid = a.indexrelid
        join pg_catalog.pg_namespace na on na.oid = ca.relnamespace and na.nspname = 'public'
        join pg_catalog.pg_index b on b.indrelid = a.indrelid and b.indexrelid <> a.indexrelid
        join pg_catalog.pg_class cb on cb.oid = b.indexrelid
       where ca.relname = pair[1] and cb.relname = pair[2] and not a.indisunique and b.indisunique and b.indisvalid
         and a.indkey::text = b.indkey::text and a.indclass::text = b.indclass::text and a.indoption::text = b.indoption::text
         and coalesce(pg_catalog.pg_get_expr(a.indexprs, a.indrelid), '') = coalesce(pg_catalog.pg_get_expr(b.indexprs, b.indrelid), '')
         and coalesce(pg_catalog.pg_get_expr(a.indpred, a.indrelid), '') = coalesce(pg_catalog.pg_get_expr(b.indpred, b.indrelid), '')
         and not exists (select 1 from pg_catalog.pg_constraint k where k.conindid = a.indexrelid)) then
      execute format('drop index if exists public.%I', pair[1]);
    end if;
  end loop;
end $$;
