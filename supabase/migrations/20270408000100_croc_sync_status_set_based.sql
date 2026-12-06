-- =============================================================================
-- Architecture optimisation, part 3 (docs/architecture/ARCHITECTURE_AUDIT.md: DB-04): the Super Admin's Crocodial sync status
-- (croc_sync_status, GET /crocodial/sync) no longer runs a function for every stored call.
--
-- "Not attributed" counts the calls, follow-ups and leads whose Crocodial user had no approved mapping at the record's time. It asked
-- private.croc_person_at(connection, user, time) once per row, three times over every connection's records and once more for the per-user
-- list: each call is a small query of its own. On a scratch database with 2,000,000 calls the page took 102 seconds, far beyond the 8 seconds
-- a signed-in request gets; at about 150,000 calls it would already stop working.
--
-- The same question is now asked as one "not exists" against the mappings (the body of croc_person_at, written in place), once for all
-- connections, which the database answers for all rows at once (and the calls are read once for the total and the per-user list, not
-- twice). Nothing else in the function is touched: same answer, same shape, same check that the caller is the administrator. supabase/tests/crocodial_sync_status_fast_test.sql keeps the previous body as test.old_croc_sync_status and compares the two.
--
-- Safe to run twice; pasteable in the SQL editor. No data is touched. To go back: re-run croc_sync_status from 20270115000200.
-- =============================================================================

create or replace function public.croc_sync_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_admin();
  return coalesce((
    -- Records whose Crocodial user has no mapping in effect at the record's time (the rule of the per-record helper, written in place),
    -- counted once for all connections: per connection and Crocodial user for calls, per connection for follow-ups and leads. A record
    -- with no user at all has no mapping either, so it is counted here too (for calls: as the row whose user is empty).
    with um_calls as (
      select x.connection_id, x.called_by_ext as ext, count(*) as n from public.crocodial_ext_calls x
       where x.missing_since is null and not exists (select 1 from public.crocodial_employee_mappings m where m.connection_id = x.connection_id and m.external_employee_id = x.called_by_ext and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null and m.effective_from <= coalesce(x.call_at, now()) and (m.ended_at is null or m.ended_at > coalesce(x.call_at, now())))
       group by x.connection_id, x.called_by_ext),
    um_followups as (
      select x.connection_id, count(*) as n from public.crocodial_ext_followups x
       where x.missing_since is null and not exists (select 1 from public.crocodial_employee_mappings m where m.connection_id = x.connection_id and m.external_employee_id = x.created_by_ext and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null and m.effective_from <= coalesce(x.external_created_at, now()) and (m.ended_at is null or m.ended_at > coalesce(x.external_created_at, now())))
       group by x.connection_id),
    um_leads as (
      select x.connection_id, count(*) as n from public.crocodial_ext_leads x
       where x.missing_since is null and not exists (select 1 from public.crocodial_employee_mappings m where m.connection_id = x.connection_id and m.external_employee_id = x.assigned_to_ext and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null and m.effective_from <= coalesce(now(), now()) and (m.ended_at is null or m.ended_at > coalesce(now(), now())))
       group by x.connection_id)
    select jsonb_agg(jsonb_build_object(
      'connectionId', c.id,
      'syncable', private.croc_connection_syncable(c.id),
      'lastManualSyncAt', c.last_manual_sync_at,
      'resources', coalesce((select jsonb_agg(jsonb_build_object('resource', s.resource, 'checkpoint', s.checkpoint, 'lastFullAt', s.last_full_at,
                    'running', s.running_since is not null and s.running_since > now() - interval '10 minutes', 'inProgress', s.next_page is not null,
                    'lastRunAt', s.last_run_at, 'lastOkAt', s.last_ok_at, 'lastError', s.last_error, 'rowsLastRun', s.rows_last_run,
                    'skippedLastRun', s.skipped_last_run) order by s.resource)
                  from public.crocodial_sync_state s where s.connection_id = c.id), '[]'::jsonb),
      'counts', jsonb_build_object(
        'leads', (select count(*) from public.crocodial_ext_leads x where x.connection_id = c.id and x.missing_since is null),
        'calls', (select count(*) from public.crocodial_ext_calls x where x.connection_id = c.id and x.missing_since is null),
        'followups', (select count(*) from public.crocodial_ext_followups x where x.connection_id = c.id and x.missing_since is null),
        'remarks', (select count(*) from public.crocodial_ext_remarks x where x.connection_id = c.id and x.missing_since is null),
        'missing', (select count(*) from public.crocodial_ext_calls x where x.connection_id = c.id and x.missing_since is not null)
                 + (select count(*) from public.crocodial_ext_leads x where x.connection_id = c.id and x.missing_since is not null)),
      -- records whose Crocodial user has no approved mapping at the record's time: kept, never counted for anyone
      'unmatched', jsonb_build_object(
        'calls', (select coalesce(sum(u.n), 0)::bigint from um_calls u where u.connection_id = c.id),
        'followups', (select coalesce(sum(u.n), 0)::bigint from um_followups u where u.connection_id = c.id),
        'leads', (select coalesce(sum(u.n), 0)::bigint from um_leads u where u.connection_id = c.id)),
      'unmatchedByUser', coalesce((select jsonb_agg(jsonb_build_object('externalId', u.ext, 'name', e.name, 'calls', u.n) order by u.n desc)
                  from (select uc.ext, uc.n from um_calls uc where uc.connection_id = c.id) u
                  left join public.crocodial_ext_employees e on e.connection_id = c.id and e.external_id = u.ext), '[]'::jsonb),
      'recentRuns', coalesce((select jsonb_agg(r order by (r ->> 'finishedAt') desc) from (
                  select jsonb_build_object('resource', x.resource, 'startedAt', x.started_at, 'finishedAt', x.finished_at, 'outcome', x.outcome,
                         'fullPull', x.full_pull, 'pages', x.pages, 'rows', x.rows_stored, 'skipped', x.rows_skipped, 'error', x.error) as r
                    from public.crocodial_sync_runs x where x.connection_id = c.id order by x.finished_at desc limit 20) z), '[]'::jsonb)
    ) order by c.created_at) from public.crocodial_connections c), '[]'::jsonb);
end $$;
revoke all on function public.croc_sync_status() from public, anon;
grant execute on function public.croc_sync_status() to authenticated, service_role;
