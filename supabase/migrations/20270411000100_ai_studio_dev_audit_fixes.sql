-- =============================================================================
-- AI Studio developer management, Phase 1a: fixes for problems found by the Phase 0 audit
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §3, AS-01 to AS-05 and AS-13; the owner's decision D15).
-- Run after 20270409000100_croc_status_filter_any_case.sql. Safe to run twice; no temporary tables; no data is deleted or changed.
--
--   AS-01  The reporter's own bug list (bug_my_list) no longer returns the developers' names (contributors, lastUpdateBy). The reporter's
--          detail never had them; the list had them by accident since 20270312000400.
--   AS-02  bug_my_list accepts the Testing filter (the API already allowed it).
--   AS-03  An internal comment (bug_dev_comment) is audited (DEV_BUG_COMMENTED) and bumps the bug's version, so a screen loaded before it is told.
--   AS-04  The quick status change (bug_dev_set_status) takes the version the screen was loaded with, like Add Progress Update, so it cannot
--          overwrite another developer's change. Without it (older screens) it behaves as before.
--   AS-05  The first bug form's function public.bug_submit (20270122000300, replaced by bug_report) is no longer callable by signed-in users.
--   AS-13  AI Studio has no Department Head, so nobody could decide an AI Studio Team Lead's performance record. The Managing Director
--          (Super Admin, AI Studio's administrator) now decides AI Studio Team Leads' records and the records of AI Studio Team Members who
--          have no Team Lead, as they already do for those people's daily reports. Other departments are unchanged.
--
-- Rollback: run again the earlier bodies of bug_my_list (20270128000200), bug_dev_comment and bug_dev_set_status (20270312000400),
-- perf2_can_decide (20270209000100), then
--   drop function if exists public.bug_dev_set_status(uuid, text, text, integer);
--   grant execute on function public.bug_submit(text, text, text, uuid[], text) to authenticated;
-- =============================================================================

-- ---------------------------------------------------------------------------
-- AS-01, AS-02: the reporter's own list
-- ---------------------------------------------------------------------------
create or replace function public.bug_my_list(p_status text default null, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_employee();
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if p_status is not null and p_status not in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED', 'OPEN', 'DONE') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = '22023';
  end if;
  -- the team's names stay internal: the reporter sees the status, the progress, the primary contact and the conversation (as in bug_my_detail)
  return coalesce((select jsonb_agg((private.dev_bug_row(b) - 'contributors' - 'lastUpdateBy') || jsonb_build_object('resolutionNote', b.resolution_note)
                                    order by b.created_at desc)
                     from (select * from public.dev_bugs x
                            where x.reporter_id = me.id
                              and (p_status is null or case p_status when 'OPEN' then private.dev_bug_open(x.status) when 'DONE' then not private.dev_bug_open(x.status)
                                                                      else x.status = p_status end)
                              and (v_term is null or x.title ilike '%' || private.like_escape(v_term) || '%' or x.reference ilike '%' || private.like_escape(v_term) || '%')
                            order by x.created_at desc limit 200) b), '[]'::jsonb);
end $$;
revoke all on function public.bug_my_list(text, text) from public, anon;
grant execute on function public.bug_my_list(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- AS-03: an internal comment is audited and counts as a change of the bug (version)
-- ---------------------------------------------------------------------------
create or replace function public.bug_dev_comment(p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_note is null or length(v_note) > 3000 then
    raise exception 'VALIDATION_ERROR: Write a comment (up to 3000 characters).' using errcode = '22023';
  end if;
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  perform private.dev_bug_event(b.id, 'COMMENT', 'DEV', v_note, '{}'::jsonb);
  update public.dev_bugs set updated_at = now(), version = version + 1 where id = b.id returning * into b;
  perform private.write_audit('DEV_BUG_COMMENTED', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'length', length(v_note)));
  return private.dev_bug_json(b, true);
end $$;
revoke all on function public.bug_dev_comment(uuid, text) from public, anon;
grant execute on function public.bug_dev_comment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- AS-04: the quick status change checks the version the screen was loaded with (when sent)
-- ---------------------------------------------------------------------------
drop function if exists public.bug_dev_set_status(uuid, text, text);
create or replace function public.bug_dev_set_status(p_id uuid, p_status text, p_note text default null, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status is null or p_status not in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED') then
    raise exception 'VALIDATION_ERROR: Choose Pending, Under Review, In Progress, Testing, Pending Information, Resolved, Rejected or Closed.' using errcode = '22023';
  end if;
  if p_status in ('RESOLVED', 'REJECTED') and (v_note is null or length(v_note) < 5) then
    raise exception 'VALIDATION_ERROR: %', case p_status when 'RESOLVED' then 'Write the resolution note (at least 5 characters). The employee will read it.'
                                                  else 'Write why it is rejected (at least 5 characters). The employee will read it.' end using errcode = '22023';
  end if;
  if length(coalesce(v_note, '')) > 3000 then
    raise exception 'VALIDATION_ERROR: The note can have at most 3000 characters.' using errcode = '22023';
  end if;
  select * into b from public.dev_bugs where id = p_id;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  if b.status = p_status and v_note is null then
    return private.dev_bug_json(b, true);
  end if;
  -- bug_dev_add_update locks the row and refuses a status change made on an out-of-date screen (CONFLICT) when a version is given
  return public.bug_dev_add_update(p_id, coalesce(v_note, 'Status changed to ' || private.dev_bug_status_label(p_status) || '.'), p_status, null, v_note,
                                   p_expected_version, null);
end $$;
revoke all on function public.bug_dev_set_status(uuid, text, text, integer) from public, anon;
grant execute on function public.bug_dev_set_status(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- AS-05: the first bug form's function is not callable any more (bug_report replaced it; nothing in the app calls it)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.bug_submit(text, text, text, uuid[], text)') is not null then
    revoke all on function public.bug_submit(text, text, text, uuid[], text) from public, anon, authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- AS-13 (D15): who decides a performance record. Unchanged, plus: in AI Studio (which has no Department Head) the Managing Director
-- (Super Admin) decides Team Leads' records and the records of Team Members without a Team Lead.
-- ---------------------------------------------------------------------------
create or replace function private.perf2_can_decide(p_subject uuid, p_role text, p_department uuid, p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_id() is not null and p_subject is distinct from auth.uid() and (
    case p_role
      when 'TEAM_HEAD' then private.head_covers(auth.uid(), p_department, p_team)
      else private.tdr_reviews(p_subject, p_department, p_team) end
    or (p_department is not null and p_department = private.ai_studio_department()
        and private.my_role() = 'SUPER_ADMIN'
        and (p_role = 'TEAM_HEAD' or private.direct_lead_of(p_subject) is null)))
$$;
revoke all on function private.perf2_can_decide(uuid, text, uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
