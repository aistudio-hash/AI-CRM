-- =============================================================================
-- Architecture optimisation, part 3 (migration 20270408000100): the faster Crocodial sync status answers exactly as the function it replaces.
-- The previous body (from 20270115000200) is kept below as test.old_croc_sync_status and compared with public.croc_sync_status on data made
-- for the edges of "not attributed": a user mapped only for a period (calls before, inside and after it), a user never mapped, a record
-- with no user, records marked missing, a mapping that ended, two connections with the same Crocodial user id. The per-user list is ordered
-- by count only (ties are in no defined order in either version), so it is compared sorted. Uses its own connections (removed at the end).
-- Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: the faster sync status answers exactly as before'
reset role;
\i supabase/migrations/20270408000100_croc_sync_status_set_based.sql
\i supabase/migrations/20270408000100_croc_sync_status_set_based.sql

create or replace function test.old_croc_sync_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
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
        'calls', (select count(*) from public.crocodial_ext_calls x where x.connection_id = c.id and x.missing_since is null
                    and (x.called_by_ext is null or private.croc_person_at(c.id, x.called_by_ext, x.call_at) is null)),
        'followups', (select count(*) from public.crocodial_ext_followups x where x.connection_id = c.id and x.missing_since is null
                    and (x.created_by_ext is null or private.croc_person_at(c.id, x.created_by_ext, x.external_created_at) is null)),
        'leads', (select count(*) from public.crocodial_ext_leads x where x.connection_id = c.id and x.missing_since is null
                    and (x.assigned_to_ext is null or private.croc_person_at(c.id, x.assigned_to_ext, now()) is null))),
      'unmatchedByUser', coalesce((select jsonb_agg(jsonb_build_object('externalId', u.ext, 'name', e.name, 'calls', u.n) order by u.n desc)
                  from (select x.called_by_ext as ext, count(*) as n from public.crocodial_ext_calls x
                         where x.connection_id = c.id and x.missing_since is null and private.croc_person_at(c.id, x.called_by_ext, x.call_at) is null
                         group by x.called_by_ext) u
                  left join public.crocodial_ext_employees e on e.connection_id = c.id and e.external_id = u.ext), '[]'::jsonb),
      'recentRuns', coalesce((select jsonb_agg(r order by (r ->> 'finishedAt') desc) from (
                  select jsonb_build_object('resource', x.resource, 'startedAt', x.started_at, 'finishedAt', x.finished_at, 'outcome', x.outcome,
                         'fullPull', x.full_pull, 'pages', x.pages, 'rows', x.rows_stored, 'skipped', x.rows_skipped, 'error', x.error) as r
                    from public.crocodial_sync_runs x where x.connection_id = c.id order by x.finished_at desc limit 20) z), '[]'::jsonb)
    ) order by c.created_at) from public.crocodial_connections c), '[]'::jsonb);
end $$;
grant execute on function test.old_croc_sync_status() to authenticated;
-- the per-user list sorted by (count, user), everything else as it is
create or replace function test.sync_status_sorted(p jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(c || jsonb_build_object('unmatchedByUser',
           (select coalesce(jsonb_agg(u order by (u ->> 'calls')::bigint desc, (u ->> 'externalId')::bigint nulls first), '[]'::jsonb) from jsonb_array_elements(c -> 'unmatchedByUser') u))
           order by n), '[]'::jsonb)
    from jsonb_array_elements(p) with ordinality x(c, n)
$$;

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_STATUSTEST%';
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('Status A', 'CROCODIAL_TOKEN_STATUSTEST_A', true, 'Asia/Kolkata') returning id as ca \gset
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('Status B', 'CROCODIAL_TOKEN_STATUSTEST_B', true, 'Asia/Kolkata') returning id as cb \gset
set session_replication_role = replica;
-- user 11: mapped from 20 days ago, still; user 12: mapped from 30 days ago until 10 days ago (REVOKED), then again from 5 days ago;
-- user 13: only a PENDING mapping (never in effect); user 14: never mapped; on connection B user 11 is NOT mapped
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from, ended_at) values
  (:'ca', 11, 'Eleven', test.id('tm_a'), test.dept('wabastore'), 'SALES', 'APPROVED', now() - interval '20 days', now() - interval '20 days', null),
  (:'ca', 12, 'Twelve', test.id('tm_b'), test.dept('wabastore'), 'SALES', 'REVOKED', now() - interval '30 days', now() - interval '30 days', now() - interval '10 days'),
  (:'ca', 12, 'Twelve again', test.id('tm_c'), test.dept('wabastore'), 'SALES', 'APPROVED', now() - interval '5 days', now() - interval '5 days', null),
  (:'ca', 13, 'Thirteen', test.id('th_wab'), test.dept('wabastore'), 'SALES', 'PENDING', null, null, null);
insert into crocodial_ext_employees (connection_id, external_id, name) values (:'ca', 11, 'Eleven'), (:'ca', 12, 'Twelve'), (:'ca', 14, 'Fourteen'), (:'cb', 11, 'Other eleven');
-- 400 calls on A over 40 days, by users 11 to 14 and by nobody; some with no time; some marked missing. 60 calls on B by user 11.
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected, missing_since)
select :'ca', g, case when g % 9 = 0 then null else 11 + g % 4 end, 1 + g % 30, 'outgoing', case when g % 37 = 0 then null else now() - ((g % 40) || ' days')::interval - interval '1 hour' end,
       g % 100, true, case when g % 23 = 0 then now() end
  from generate_series(1, 400) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, call_type, call_at) select :'cb', g, 11, 'outgoing', now() - (g || ' hours')::interval from generate_series(1, 60) g;
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, lead_ext, note, scheduled_at, done, external_created_at, missing_since)
select :'ca', g, case when g % 7 = 0 then null else 11 + g % 4 end, 1 + g % 30, 'f', now(), false, case when g % 13 = 0 then null else now() - ((g % 40) || ' days')::interval end,
       case when g % 19 = 0 then now() end
  from generate_series(1, 150) g;
insert into crocodial_ext_leads (connection_id, external_id, name, assigned_to_ext, missing_since)
select :'ca', g, 'Status lead ' || g, case when g % 6 = 0 then null else 11 + g % 4 end, case when g % 17 = 0 then now() end from generate_series(1, 120) g;
insert into crocodial_ext_leads (connection_id, external_id, name, assigned_to_ext) select :'cb', g, 'Other ' || g, 11 from generate_series(1, 10) g;
set session_replication_role = origin;

set role authenticated;
select test.login('sa');
create temp table status_cmp as select test.old_croc_sync_status() as o, public.croc_sync_status() as n;
reset role;
select test.check((select test.sync_status_sorted(o) = test.sync_status_sorted(n) from status_cmp), 'the new function answers exactly as the previous one, for every connection');
select test.check((select jsonb_array_length(n) >= 2 from status_cmp), 'and the comparison covered several connections');

\echo '   the figures themselves'
create temp table status_a as select c from status_cmp, jsonb_array_elements(n) c where c ->> 'connectionId' = :'ca';
create temp table status_b as select c from status_cmp, jsonb_array_elements(n) c where c ->> 'connectionId' = :'cb';
-- counted by hand with the rule itself: a call is attributed when its user has an APPROVED or REVOKED mapping whose period holds the call's time
select test.check((select (c -> 'unmatched' ->> 'calls')::int from status_a) = (
    select count(*) from crocodial_ext_calls x where x.connection_id = :'ca' and x.missing_since is null and (
      (x.called_by_ext = 11 and coalesce(x.call_at, now()) >= now() - interval '20 days')
      or (x.called_by_ext = 12 and ((coalesce(x.call_at, now()) >= now() - interval '30 days' and coalesce(x.call_at, now()) < now() - interval '10 days') or coalesce(x.call_at, now()) >= now() - interval '5 days'))) is not true),
  'calls before a mapping began, after it ended, by a never-mapped or pending user, or by nobody are "not attributed"; the others are not');
select test.check((select (c -> 'unmatched' ->> 'calls')::int > 0 and (c -> 'unmatched' ->> 'calls')::int < (c -> 'counts' ->> 'calls')::int from status_a), 'some calls are attributed and some are not');
select test.check((select (c -> 'unmatched' ->> 'calls')::bigint = (select sum((u ->> 'calls')::bigint) from jsonb_array_elements(c -> 'unmatchedByUser') u) from status_a),
  'the per-user list adds up to the total');
select test.check((select count(*) = 1 from status_a, jsonb_array_elements(c -> 'unmatchedByUser') u where u ->> 'externalId' is null), 'calls with no Crocodial user are one row of the list');
select test.check((select (u ->> 'name') = 'Fourteen' from status_a, jsonb_array_elements(c -> 'unmatchedByUser') u where u ->> 'externalId' = '14'), 'a never-mapped user is listed with the name');
select test.check((select (c -> 'unmatched' ->> 'calls')::int = 60 and (c -> 'unmatched' ->> 'leads')::int = 10 from status_b),
  'the same Crocodial user id on another connection is not attributed through the first connection''s mapping');
select test.check((select (c -> 'counts' ->> 'missing')::int = (select count(*) from crocodial_ext_calls where connection_id = :'ca' and missing_since is not null)
                                                            + (select count(*) from crocodial_ext_leads where connection_id = :'ca' and missing_since is not null) from status_a),
  'records marked missing are counted as missing, not as "not attributed"');
select test.check((select (c -> 'unmatched' ->> 'followups')::int > 0 and (c -> 'unmatched' ->> 'leads')::int > 0 from status_a), 'follow-ups and leads are counted too');

\echo '   who may ask'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select public.croc_sync_status()$$, 'a Team Member cannot read the sync status', 'FORBIDDEN');
reset role;
select test.check(not has_function_privilege('anon', 'public.croc_sync_status()', 'execute'), 'never signed-out visitors');
select test.check((select prosrc not like '%private.croc_person_at(%' from pg_proc where oid = 'public.croc_sync_status()'::regprocedure), 'no function is run per stored call any more');

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_STATUSTEST%';
drop function test.old_croc_sync_status();
drop function test.sync_status_sorted(jsonb);
drop table status_cmp, status_a, status_b;
\echo '=== CROCODIAL SYNC STATUS FAST TESTS PASSED ==='
